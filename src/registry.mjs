/**
 * Provider registry: loads every adapter file in `providers/`, validates it and
 * resolves model names.
 *
 * Adding a provider to ZeroToken Hub means adding one file to `providers/`.
 * No core file needs to change. A file exports either an adapter object or a
 * factory function `({ config }) => adapter`.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toStringList } from "./util.mjs";

const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MODEL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;

function validateHttpUrl(value, field, providerId) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new Error(`Provider "${providerId}" has an invalid ${field}: "${value}".`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Provider "${providerId}" ${field} must use http or https.`);
  }
  return url.href;
}

function normalizeModels(providerId, models) {
  const list = Array.isArray(models) && models.length ? models : [{ id: "default", name: "Site default" }];
  const seen = new Set();
  return list.map((model) => {
    const id = String(model?.id ?? "").trim();
    if (!MODEL_ID_RE.test(id)) {
      throw new Error(`Provider "${providerId}" has an invalid model id "${id}".`);
    }
    if (seen.has(id)) {
      throw new Error(`Provider "${providerId}" lists model "${id}" twice.`);
    }
    seen.add(id);
    const contextWindow = Number(model?.contextWindow);
    return {
      id,
      name: String(model?.name ?? id),
      contextWindow: Number.isFinite(contextWindow) && contextWindow > 0 ? Math.trunc(contextWindow) : 32000,
    };
  });
}

/**
 * Validate and normalize one adapter definition. DOM adapters usually come
 * from `defineSite()` in lib/dom-adapter.mjs; this function repeats the checks
 * so a hand-written adapter object cannot slip through malformed.
 */
export function normalizeAdapter(def) {
  if (!def || typeof def !== "object") {
    throw new Error("The adapter module must export an object or a factory function.");
  }
  const id = String(def.id ?? "").trim();
  if (!PROVIDER_ID_RE.test(id)) {
    throw new Error(`Invalid provider id "${id}". Use lowercase letters, digits and dashes (max 40 characters).`);
  }
  const name = String(def.name ?? "").trim();
  if (!name) {
    throw new Error("The provider needs a name.");
  }
  if (def.kind !== "local" && def.kind !== "dom") {
    throw new Error(`Unsupported provider kind "${def.kind}" (use "local" or "dom").`);
  }
  const models = normalizeModels(id, def.models);
  const base = {
    id,
    name,
    kind: def.kind,
    vendor: String(def.vendor ?? ""),
    description: String(def.description ?? ""),
    notes: String(def.notes ?? ""),
    experimental: def.experimental ?? def.kind !== "local",
    models,
  };

  if (def.kind === "local") {
    if (typeof def.chat !== "function") {
      throw new Error("Local providers need a chat() function.");
    }
    return {
      ...base,
      needsLogin: false,
      siteUrl: null,
      loginUrl: null,
      newChatUrl: null,
      cookieDomains: [],
      loginCookies: [],
      chat: def.chat,
    };
  }

  const needsLogin = def.needsLogin !== false;
  const selectors = def.selectors ?? {};
  const input = toStringList(selectors.input);
  const response = toStringList(selectors.response);
  if (!input.length || !response.length) {
    throw new Error("Site providers need selectors.input and selectors.response.");
  }
  const settleMs = Number(def.settleMs);
  return {
    ...base,
    kind: "dom",
    needsLogin,
    siteUrl: validateHttpUrl(def.siteUrl, "siteUrl", id),
    loginUrl: needsLogin ? validateHttpUrl(def.loginUrl ?? def.siteUrl, "loginUrl", id) : null,
    newChatUrl: validateHttpUrl(def.newChatUrl ?? def.siteUrl, "newChatUrl", id),
    cookieDomains: toStringList(def.cookieDomains),
    loginCookies: toStringList(def.loginCookies),
    selectors: {
      input,
      response,
      streaming: toStringList(selectors.streaming),
      submit: toStringList(selectors.submit),
    },
    submitMode: ["auto", "enter", "click"].includes(def.submitMode) ? def.submitMode : "auto",
    settleMs: Number.isFinite(settleMs) && settleMs > 0 ? Math.round(settleMs) : undefined,
  };
}

/**
 * Load all provider files. A broken adapter is reported in `errors` and does
 * not stop the gateway or the other providers from working.
 */
export async function loadAdapters({ config }) {
  const dir = path.join(config.rootDir, "providers");
  let entries;
  try {
    entries = await fs.readdir(dir);
  } catch (err) {
    throw new Error(`Could not read the providers folder ${dir}: ${err.message}`);
  }
  const files = entries.filter((file) => file.endsWith(".mjs")).sort();
  const adapters = [];
  const errors = [];
  for (const file of files) {
    try {
      const mod = await import(pathToFileURL(path.join(dir, file)).href);
      let def = mod.default;
      if (typeof def === "function") {
        def = await def({ config });
      }
      const adapter = normalizeAdapter(def);
      if (adapters.some((item) => item.id === adapter.id)) {
        throw new Error(`Duplicate provider id "${adapter.id}".`);
      }
      adapters.push(adapter);
    } catch (err) {
      errors.push(`${file}: ${err?.message ?? err}`);
    }
  }
  // Built-in, non-experimental providers first, then alphabetical by name.
  adapters.sort(
    (a, b) =>
      Number(a.experimental) - Number(b.experimental) ||
      Number(b.kind === "local") - Number(a.kind === "local") ||
      a.name.localeCompare(b.name),
  );
  return { adapters, errors };
}

/**
 * Find a model by exact "provider/model" id, by provider id (first model), or
 * by a bare model id when it is unique across providers.
 * @returns {{adapter: object, model: object, id: string} | null}
 */
export function findExactModel(spec, adapters) {
  const raw = String(spec ?? "").trim();
  if (!raw) {
    return null;
  }
  const slash = raw.indexOf("/");
  if (slash > 0) {
    const providerId = raw.slice(0, slash);
    const modelId = raw.slice(slash + 1);
    const adapter = adapters.find((item) => item.id === providerId);
    if (!adapter) {
      return null;
    }
    const model = adapter.models.find((item) => item.id === modelId);
    if (!model) {
      return null;
    }
    return { adapter, model, id: `${adapter.id}/${model.id}` };
  }
  const byProvider = adapters.find((item) => item.id === raw);
  if (byProvider) {
    return { adapter: byProvider, model: byProvider.models[0], id: `${byProvider.id}/${byProvider.models[0].id}` };
  }
  const matches = [];
  for (const adapter of adapters) {
    for (const model of adapter.models) {
      if (model.id === raw) {
        matches.push({ adapter, model, id: `${adapter.id}/${model.id}` });
      }
    }
  }
  return matches.length === 1 ? matches[0] : null;
}
