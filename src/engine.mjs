/**
 * The engine connects three things:
 *   - provider adapters (what sites/models exist),
 *   - the debug browser (CDP), for session detection and DOM automation,
 *   - callers (the OpenAI-compatible API and the AskOnce endpoint).
 *
 * It also turns OpenAI-style `messages` into a single prompt for web chat
 * pages, because each web request runs in a fresh tab with no saved history.
 */
import { CdpConnection, CdpError } from "./cdp.mjs";
import { runDomChat } from "../lib/dom-adapter.mjs";
import { GatewayError, truncate } from "./util.mjs";
import { findExactModel } from "./registry.mjs";

const ROLE_LABELS = { user: "User", assistant: "Assistant", tool: "Tool" };

/** True when a cookie domain (".example.com") belongs to one of `domains`. */
export function cookieDomainMatches(cookieDomain, domains) {
  const clean = String(cookieDomain ?? "").toLowerCase().replace(/^\./, "");
  if (!clean) {
    return false;
  }
  return domains.some((domain) => {
    const wanted = String(domain ?? "").toLowerCase().replace(/^\./, "");
    return wanted && (clean === wanted || clean.endsWith(`.${wanted}`));
  });
}

/**
 * Validate incoming OpenAI-style messages and flatten content parts to text.
 * @returns {{role: string, content: string}[]}
 */
export function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new GatewayError(400, "'messages' must be a non-empty array.", "invalid_request");
  }
  const allowed = new Set(["system", "developer", "user", "assistant", "tool"]);
  return messages.map((message, index) => {
    if (!message || typeof message !== "object") {
      throw new GatewayError(400, `messages[${index}] must be an object.`, "invalid_request");
    }
    const role = String(message.role ?? "");
    if (!allowed.has(role)) {
      throw new GatewayError(400, `messages[${index}].role "${role}" is not supported.`, "invalid_request");
    }
    let content = "";
    if (typeof message.content === "string") {
      content = message.content;
    } else if (Array.isArray(message.content)) {
      content = message.content
        .map((part) => {
          if (typeof part === "string") {
            return part;
          }
          if (part && part.type === "text" && typeof part.text === "string") {
            return part.text;
          }
          return ""; // Images and other modalities are not supported by web chat pages.
        })
        .filter(Boolean)
        .join("\n");
    } else if (message.content == null) {
      content = "";
    } else {
      throw new GatewayError(400, `messages[${index}].content must be a string or an array.`, "invalid_request");
    }
    return { role, content };
  });
}

/**
 * Build the prompt text to send to a web chat page.
 *
 * With a single user message (plus optional system instructions) the prompt is
 * just that message. With a longer history, the earlier turns are written as a
 * short transcript so the site can continue the conversation in a fresh tab.
 */
export function buildPrompt(messages, { maxChars = 60000 } = {}) {
  const systemText = messages
    .filter((message) => message.role === "system" || message.role === "developer")
    .map((message) => message.content.trim())
    .filter(Boolean)
    .join("\n\n");
  const turns = messages.filter((message) => message.role !== "system" && message.role !== "developer");
  if (!turns.some((message) => message.role === "user")) {
    throw new GatewayError(400, "At least one user message is required.", "invalid_request");
  }
  const last = turns[turns.length - 1];
  if (last.role !== "user") {
    throw new GatewayError(400, "The last message must be from the user.", "invalid_request");
  }

  let prompt;
  if (turns.length === 1) {
    prompt = turns[0].content.trim();
    if (systemText) {
      prompt = `Instructions: ${systemText}\n\n${prompt}`;
    }
  } else {
    const lines = turns
      .filter((message) => message.content.trim())
      .map((message) => `${ROLE_LABELS[message.role] ?? "Message"}: ${message.content.trim()}`);
    const header = "Continue this conversation. Use the earlier turns as context and answer the last message from the user. Reply only with your answer.";
    const body = `${systemText ? `Instructions: ${systemText}\n\n` : ""}${lines.join("\n\n")}`;
    prompt = `${header}\n\n${body}`;
  }

  prompt = prompt.trim();
  if (!prompt) {
    throw new GatewayError(400, "The user message is empty.", "invalid_request");
  }
  if (prompt.length > maxChars) {
    const headerLength = prompt.indexOf("\n\n");
    const header = headerLength > 0 && headerLength < 400 ? prompt.slice(0, headerLength + 2) : "";
    prompt = `${header}...(earlier text omitted)...\n\n${prompt.slice(-(maxChars - header.length - 40))}`;
  }
  return prompt;
}

/** Summarize matched cookies: whether a sign-in cookie is present and when it expires. */
function summarizeCookies(matched, loginCookies) {
  const login = new Set(loginCookies);
  let loggedIn = false;
  let loginExpiry = null;
  let anyExpiry = null;
  for (const cookie of matched) {
    const expiresMs = typeof cookie.expires === "number" && cookie.expires > 0 ? cookie.expires * 1000 : null;
    const isLogin = login.has(cookie.name) && Boolean(cookie.value);
    if (isLogin) {
      loggedIn = true;
      if (expiresMs && (loginExpiry === null || expiresMs > loginExpiry)) {
        loginExpiry = expiresMs;
      }
    }
    if (expiresMs && (anyExpiry === null || expiresMs > anyExpiry)) {
      anyExpiry = expiresMs;
    }
  }
  return { loggedIn, expiresAt: loginExpiry ?? anyExpiry ?? null };
}

/** Model ids the gateway accepts, without runtime status. */
export function modelEntries(adapters) {
  const entries = [];
  for (const adapter of adapters) {
    for (const model of adapter.models) {
      entries.push({
        id: `${adapter.id}/${model.id}`,
        provider: adapter.id,
        providerName: adapter.name,
        modelId: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        experimental: Boolean(adapter.experimental),
        kind: adapter.kind,
      });
    }
  }
  return entries;
}

export class Engine {
  constructor({ config, adapters }) {
    this.config = config;
    this.adapters = adapters;
    this.statusCache = null;
  }

  /** Public provider metadata plus the live status of the debug browser and sessions. */
  async getStatuses({ refresh = false } = {}) {
    const cacheMs = 2000;
    if (!refresh && this.statusCache && Date.now() - this.statusCache.at < cacheMs) {
      return this.statusCache.value;
    }

    const browser = { connected: false, browser: null, error: null };
    let cookies = [];
    try {
      const connection = await CdpConnection.connect(this.config.cdpUrl, {
        timeoutMs: this.config.timeouts.detectMs,
      });
      try {
        browser.connected = true;
        browser.browser = connection.version.browser;
        cookies = await connection.getCookies();
      } finally {
        connection.close();
      }
    } catch (err) {
      browser.error = err instanceof Error ? err.message : String(err);
    }

    const providers = this.adapters.map((adapter) => {
      const base = {
        id: adapter.id,
        name: adapter.name,
        vendor: adapter.vendor,
        kind: adapter.kind,
        experimental: Boolean(adapter.experimental),
        needsLogin: Boolean(adapter.needsLogin),
        description: adapter.description,
        notes: adapter.notes,
        siteUrl: adapter.siteUrl,
        loginUrl: adapter.loginUrl,
        models: adapter.models.map((model) => ({
          id: `${adapter.id}/${model.id}`,
          modelId: model.id,
          name: model.name,
          contextWindow: model.contextWindow,
        })),
      };
      if (adapter.kind === "local") {
        return { ...base, status: "ready", expiresAt: null, cookieCount: 0 };
      }
      if (!browser.connected) {
        return { ...base, status: "browser-offline", expiresAt: null, cookieCount: 0 };
      }
      if (!adapter.needsLogin) {
        return { ...base, status: "ready", expiresAt: null, cookieCount: 0 };
      }
      const matched = cookies.filter((cookie) =>
        cookieDomainMatches(cookie.domain, adapter.cookieDomains),
      );
      const { loggedIn, expiresAt } = summarizeCookies(matched, adapter.loginCookies);
      let status = "logged-out";
      if (loggedIn) {
        status = "logged-in";
      } else if (matched.length > 0) {
        status = "maybe";
      }
      return { ...base, status, expiresAt, cookieCount: matched.length };
    });

    const value = { browser, providers, warnings: [] };
    this.statusCache = { at: Date.now(), value };
    return value;
  }

  /**
   * Resolve a model string (alias, "auto", "provider/model", provider id or a
   * unique bare model id) to a concrete adapter and model.
   */
  async resolveModel(spec) {
    const rawInput = spec == null || spec === "" ? this.config.defaultModel : String(spec).trim();
    if (!rawInput) {
      throw new GatewayError(404, "No model was given and no default model is configured.", "model_not_found");
    }
    let target = rawInput;
    if (Object.prototype.hasOwnProperty.call(this.config.aliases, target)) {
      target = this.config.aliases[target];
    }
    if (target === "auto" || target === "zt/auto") {
      return this.#resolveAuto(rawInput);
    }
    const found = findExactModel(target, this.adapters);
    if (!found) {
      throw new GatewayError(
        404,
        `Unknown model "${rawInput}". Call GET /v1/models to see the available model ids.`,
        "model_not_found",
      );
    }
    return { ...found, auto: false };
  }

  /** "auto" prefers a signed-in site, then the built-in playground, then the demo model. */
  async #resolveAuto(requested) {
    const statuses = await this.getStatuses();
    const byStatus = (status) => statuses.providers.filter((provider) => provider.status === status);
    const siteOrder = [
      ...byStatus("logged-in").filter((provider) => provider.kind === "dom" && provider.experimental),
      ...byStatus("maybe").filter((provider) => provider.kind === "dom" && provider.experimental),
      ...byStatus("ready").filter((provider) => provider.id !== "demo"),
      ...byStatus("ready").filter((provider) => provider.id === "demo"),
    ];
    const chosen = siteOrder[0]?.id ?? this.adapters[0]?.id;
    const adapter = this.adapters.find((item) => item.id === chosen);
    if (!adapter) {
      throw new GatewayError(503, "No providers are loaded.", "no_providers");
    }
    const model = adapter.models[0];
    return { adapter, model, id: `${adapter.id}/${model.id}`, auto: true, requested };
  }

  /** Open a provider's login page in a new tab of the debug browser. */
  async openLogin(providerId) {
    const adapter = this.adapters.find((item) => item.id === providerId);
    if (!adapter) {
      throw new GatewayError(404, `Unknown provider "${providerId}".`, "not_found");
    }
    if (!adapter.loginUrl) {
      throw new GatewayError(400, `${adapter.name} does not need a login page.`, "no_login_required");
    }
    let connection;
    try {
      connection = await CdpConnection.connect(this.config.cdpUrl, {
        timeoutMs: this.config.timeouts.detectMs,
      });
    } catch {
      throw new GatewayError(
        503,
        `No debug browser is reachable at ${this.config.cdpUrl}. Start it with "npm run chrome" first.`,
        "browser_unavailable",
      );
    }
    try {
      await connection.createTarget(adapter.loginUrl);
      return { ok: true, url: adapter.loginUrl };
    } catch (err) {
      throw new GatewayError(502, `Could not open ${adapter.loginUrl}: ${err.message}`, "cdp_error");
    } finally {
      connection.close();
    }
  }

  /**
   * Run one chat request.
   * @param {object} options
   * @param {string} options.modelSpec
   * @param {{role: string, content: string}[]} options.messages  Normalized messages.
   * @param {AbortSignal} [options.signal]
   * @param {(delta: string) => void} [options.onDelta]
   * @returns {Promise<{text: string, model: string}>}
   */
  async chat({ modelSpec, messages, signal, onDelta = () => {} }) {
    const resolved = await this.resolveModel(modelSpec);
    const prompt = buildPrompt(messages, { maxChars: this.config.maxPromptChars });

    if (resolved.adapter.kind === "local") {
      let text;
      try {
        text = await resolved.adapter.chat({
          messages,
          prompt,
          model: resolved.model.id,
          signal,
          onDelta,
        });
      } catch (err) {
        if (err?.name === "AbortError") {
          throw err;
        }
        throw new GatewayError(502, `${resolved.adapter.name} failed: ${err?.message ?? err}`, "provider_error");
      }
      if (typeof text !== "string" || !text.trim()) {
        throw new GatewayError(502, `${resolved.adapter.name} returned an empty answer.`, "empty_reply");
      }
      return { text, model: resolved.id };
    }

    const statuses = await this.getStatuses();
    if (!statuses.browser.connected) {
      throw new GatewayError(
        503,
        `No debug browser is reachable at ${this.config.cdpUrl}. Start it with "npm run chrome" and try again.`,
        "browser_unavailable",
      );
    }
    if (resolved.adapter.needsLogin) {
      const provider = statuses.providers.find((item) => item.id === resolved.adapter.id);
      if (provider?.status === "logged-out") {
        throw new GatewayError(
          502,
          `${resolved.adapter.name} has no session cookies in the debug browser. Open the Providers tab, click "Open site", sign in, then try again.`,
          "site_login_required",
        );
      }
    }

    let connection;
    try {
      connection = await CdpConnection.connect(this.config.cdpUrl, {
        timeoutMs: this.config.timeouts.detectMs,
      });
    } catch (err) {
      throw new GatewayError(
        503,
        `No debug browser is reachable at ${this.config.cdpUrl}. Start it with "npm run chrome" and try again.`,
        "browser_unavailable",
      );
    }
    try {
      const text = await runDomChat({
        adapter: resolved.adapter,
        browser: connection,
        prompt,
        signal,
        onDelta,
        timeoutMs: this.config.timeouts.chatMs,
        pollMs: this.config.timeouts.pollMs,
        settleMs: resolved.adapter.settleMs ?? this.config.timeouts.settleMs,
      });
      if (!text.trim()) {
        throw new GatewayError(502, `${resolved.adapter.name} returned an empty answer.`, "empty_reply");
      }
      return { text, model: resolved.id };
    } catch (err) {
      if (err instanceof GatewayError) {
        throw err;
      }
      if (err instanceof CdpError) {
        throw new GatewayError(
          502,
          `Browser error while talking to ${resolved.adapter.name}: ${truncate(err.message, 300)}`,
          "browser_error",
        );
      }
      throw err;
    } finally {
      connection.close();
    }
  }
}
