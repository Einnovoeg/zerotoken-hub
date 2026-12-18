/**
 * Generic DOM adapter support.
 *
 * Every "site" provider in `providers/` describes a normal web chat page:
 * where the message box is, where the assistant reply appears, and which
 * element shows that the site is still generating. `runDomChat()` drives that
 * page in the user's debug browser through CDP:
 *
 *   1. open a fresh tab on the site (the browser sends the user's own cookies)
 *   2. focus the message box and insert the prompt with `Input.insertText`
 *   3. submit with Enter and/or a click on the send button
 *   4. poll the page for the last assistant reply and emit text changes as
 *      streaming deltas
 *   5. close the tab, whether the request succeeded, failed or was cancelled
 *
 * The gateway never reads or stores the site's cookies. Everything happens in
 * the browser profile the user already controls.
 */
import { GatewayError, abortableSleep, throwIfAborted } from "../src/util.mjs";

/** Model id rules shared with the registry. */
const MODEL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;

/** Normalize a selector list from a provider file. */
function toList(value) {
  if (value == null) {
    return [];
  }
  const list = Array.isArray(value) ? value : [value];
  return list.map((item) => String(item ?? "").trim()).filter(Boolean);
}

/** Normalize the models list of a provider file. */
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
 * Turn a declarative site description into a normalized adapter object.
 * Providers call this as `export default defineSite({ ... })`.
 */
export function defineSite(def) {
  if (!def || typeof def !== "object") {
    throw new Error("defineSite() needs an object.");
  }
  const id = String(def.id ?? "").trim();
  const name = String(def.name ?? "").trim();
  if (!id || !name) {
    throw new Error("A site provider needs an 'id' and a 'name'.");
  }
  if (!def.siteUrl) {
    throw new Error(`Provider "${id}" needs 'siteUrl'.`);
  }
  const input = toList(def.selectors?.input);
  const response = toList(def.selectors?.response);
  if (!input.length) {
    throw new Error(`Provider "${id}" needs selectors.input.`);
  }
  if (!response.length) {
    throw new Error(`Provider "${id}" needs selectors.response.`);
  }
  const needsLogin = def.needsLogin !== false;
  const submitMode = ["auto", "enter", "click"].includes(def.submitMode) ? def.submitMode : "auto";
  const settleMs = Number(def.settleMs);

  return {
    ...def,
    kind: "dom",
    id,
    name,
    vendor: String(def.vendor ?? ""),
    description: String(def.description ?? ""),
    notes: String(def.notes ?? ""),
    experimental: def.experimental !== false,
    needsLogin,
    siteUrl: String(def.siteUrl),
    loginUrl: needsLogin ? String(def.loginUrl ?? def.siteUrl) : null,
    newChatUrl: String(def.newChatUrl ?? def.siteUrl),
    cookieDomains: toList(def.cookieDomains),
    loginCookies: toList(def.loginCookies),
    submitMode,
    settleMs: Number.isFinite(settleMs) && settleMs > 0 ? Math.round(settleMs) : undefined,
    selectors: {
      input,
      response,
      streaming: toList(def.selectors?.streaming),
      submit: toList(def.selectors?.submit),
    },
    models: normalizeModels(id, def.models),
  };
}

// -----------------------------------------------------------------------------
// Functions below run INSIDE the provider page. They are serialized with
// Function.prototype.toString() and evaluated through Runtime.evaluate, so they
// must be completely self-contained (no references to module scope variables).
// -----------------------------------------------------------------------------

function snapshotInPage(cfg) {
  var clean = function (value) {
    return String(value || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/\r\n/g, "\n")
      .trim();
  };
  var visible = function (el) {
    if (!el) return false;
    if (el.getClientRects && el.getClientRects().length) return true;
    return !!(el.offsetWidth || el.offsetHeight);
  };
  var pickText = function (selectors) {
    for (var s = 0; s < selectors.length; s++) {
      var nodes;
      try {
        nodes = document.querySelectorAll(selectors[s]);
      } catch (e) {
        continue;
      }
      for (var i = nodes.length - 1; i >= 0; i--) {
        var el = nodes[i];
        if (!visible(el)) continue;
        var text = clean(el.innerText || el.textContent || "");
        if (text) return text;
      }
    }
    return "";
  };
  var anyVisible = function (selectors) {
    for (var s = 0; s < selectors.length; s++) {
      var nodes;
      try {
        nodes = document.querySelectorAll(selectors[s]);
      } catch (e) {
        continue;
      }
      for (var i = 0; i < nodes.length; i++) {
        if (visible(nodes[i])) return true;
      }
    }
    return false;
  };
  return {
    text: pickText(cfg.response || []),
    streaming: anyVisible(cfg.streaming || []),
    hasInput: anyVisible(cfg.input || []),
    url: String(location.href),
    readyState: String(document.readyState),
  };
}

function focusInputInPage(cfg) {
  var visible = function (el) {
    return !!(el && ((el.getClientRects && el.getClientRects().length) || el.offsetWidth || el.offsetHeight));
  };
  for (var s = 0; s < cfg.input.length; s++) {
    var nodes;
    try {
      nodes = document.querySelectorAll(cfg.input[s]);
    } catch (e) {
      continue;
    }
    for (var i = nodes.length - 1; i >= 0; i--) {
      var el = nodes[i];
      if (!visible(el)) continue;
      try {
        el.scrollIntoView({ block: "center", inline: "nearest" });
      } catch (e) {}
      try {
        el.click();
      } catch (e) {}
      try {
        el.focus();
      } catch (e) {}
      // Select any existing text so the next insertText replaces it.
      if (typeof el.select === "function") {
        try {
          el.select();
        } catch (e) {}
      }
      var selection = window.getSelection ? window.getSelection() : null;
      if (selection) {
        try {
          var range = document.createRange();
          range.selectNodeContents(el);
          selection.removeAllRanges();
          selection.addRange(range);
        } catch (e) {}
      }
      return true;
    }
  }
  return false;
}

function inputValueInPage(cfg) {
  var visible = function (el) {
    return !!(el && ((el.getClientRects && el.getClientRects().length) || el.offsetWidth || el.offsetHeight));
  };
  for (var s = 0; s < cfg.input.length; s++) {
    var nodes;
    try {
      nodes = document.querySelectorAll(cfg.input[s]);
    } catch (e) {
      continue;
    }
    for (var i = nodes.length - 1; i >= 0; i--) {
      var el = nodes[i];
      if (!visible(el)) continue;
      if (typeof el.value === "string") return el.value;
      return String(el.innerText || el.textContent || "");
    }
  }
  return "";
}

function clickSubmitInPage(cfg) {
  var visible = function (el) {
    return !!(el && ((el.getClientRects && el.getClientRects().length) || el.offsetWidth || el.offsetHeight));
  };
  for (var s = 0; s < cfg.submit.length; s++) {
    var nodes;
    try {
      nodes = document.querySelectorAll(cfg.submit[s]);
    } catch (e) {
      continue;
    }
    for (var i = nodes.length - 1; i >= 0; i--) {
      var el = nodes[i];
      if (!visible(el)) continue;
      if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
      try {
        el.click();
        return true;
      } catch (e) {}
    }
  }
  return false;
}

/** Build an evaluate() expression that calls a self-contained page function. */
function callInPage(fn, arg) {
  return `(${fn.toString()})(${JSON.stringify(arg)})`;
}

/**
 * Work out which new text was appended when the reply changed from `previous`
 * to `next`. Handles the normal append case and sites that slightly rewrite
 * earlier text (Markdown re-rendering, citation markers, trim differences).
 * @returns {string} text to emit as a streaming delta (may be empty)
 */
export function appendedDelta(previous, next) {
  const before = String(previous ?? "");
  const after = String(next ?? "");
  if (!after || after === before) {
    return "";
  }
  if (after.startsWith(before)) {
    return after.slice(before.length);
  }
  // Find the common prefix so a rewritten tail is resent instead of dropped.
  let common = 0;
  const limit = Math.min(before.length, after.length);
  while (common < limit && before.charCodeAt(common) === after.charCodeAt(common)) {
    common += 1;
  }
  // When the new text became shorter, wait for the next poll instead of
  // emitting a confusing delta.
  if (after.length <= common) {
    return "";
  }
  return after.slice(common);
}

/**
 * Drive a site's chat page for one prompt.
 *
 * @param {object} options
 * @param {object} options.adapter   Normalized DOM adapter (see defineSite).
 * @param {import("../src/cdp.mjs").CdpConnection} options.browser  Connected debug browser.
 * @param {string} options.prompt    Prompt text to type into the page.
 * @param {AbortSignal} [options.signal]
 * @param {(delta: string) => void} [options.onDelta]
 * @param {number} [options.timeoutMs]  Overall limit for one answer.
 * @param {number} [options.pollMs]     How often to read the page.
 * @param {number} [options.settleMs]   How long the reply must stay unchanged to count as finished.
 * @returns {Promise<string>} The final reply text.
 */
export async function runDomChat(options) {
  const { adapter, browser, prompt, signal, onDelta = () => {} } = options;
  const timeoutMs = options.timeoutMs ?? 180000;
  const pollMs = options.pollMs ?? 350;
  const settleMs = options.settleMs ?? adapter.settleMs ?? 1500;
  const selectors = adapter.selectors;
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  // If a site shows a stuck "stop" button, do not wait for the full timeout
  // once the text has stopped changing for this long.
  const stuckLimitMs = Math.max(settleMs * 5, 8000);

  const targetId = await browser.createTarget("about:blank");
  let sessionId = null;

  try {
    sessionId = await browser.attach(targetId);
    await browser.send("Page.enable", {}, sessionId);
    await browser.send("Runtime.enable", {}, sessionId);

    const snapshot = async () =>
      browser.evaluate(sessionId, callInPage(snapshotInPage, selectors), { timeoutMs: 8000 });

    // 1. Navigate to a fresh chat page.
    await browser.send("Page.navigate", { url: adapter.newChatUrl }, sessionId, 15000);

    // 2. Wait until the message box exists (or the page clearly failed).
    let snap = null;
    let inputReady = false;
    while (Date.now() < deadline) {
      throwIfAborted(signal);
      await abortableSleep(250, signal);
      snap = await snapshot();
      if (typeof snap?.url === "string" && snap.url.startsWith("chrome-error://")) {
        throw new GatewayError(
          502,
          `${adapter.name} could not be loaded. Check your internet connection and the site URL.`,
          "site_unreachable",
        );
      }
      if (snap?.hasInput) {
        inputReady = true;
        break;
      }
    }
    if (!inputReady) {
      throw new GatewayError(
        502,
        `${adapter.name}: could not find the message box. You may be signed out, or the site changed its layout. Selectors tried: ${selectors.input.join(", ")}.`,
        "composer_not_found",
      );
    }
    const baselineText = snap.text || "";

    // 3. Focus the message box and type the prompt.
    const focused = await browser.evaluate(sessionId, callInPage(focusInputInPage, selectors), { timeoutMs: 8000 });
    if (!focused) {
      throw new GatewayError(502, `${adapter.name}: could not focus the message box.`, "composer_not_found");
    }
    await abortableSleep(150, signal);
    await browser.insertText(sessionId, prompt);
    await abortableSleep(200, signal);

    // 4. Submit: Enter, a click on the send button, or "auto" (Enter first,
    //    then click when the page looks like it did not send).
    const clickSubmit = async () => {
      if (!selectors.submit.length) {
        return false;
      }
      return Boolean(await browser.evaluate(sessionId, callInPage(clickSubmitInPage, selectors), { timeoutMs: 8000 }));
    };

    if (adapter.submitMode === "click") {
      if (!(await clickSubmit())) {
        await browser.pressEnter(sessionId);
      }
    } else {
      await browser.pressEnter(sessionId);
      if (adapter.submitMode === "auto") {
        await abortableSleep(900, signal);
        const current = await snapshot();
        const inputValue = String(
          (await browser.evaluate(sessionId, callInPage(inputValueInPage, selectors), { timeoutMs: 8000 })) || "",
        ).trim();
        const started =
          current.streaming || (current.text && current.text !== baselineText) || inputValue.length === 0;
        if (!started) {
          const clicked = await clickSubmit();
          if (!clicked) {
            throw new GatewayError(
              502,
              `${adapter.name}: could not send the message. You may be signed out, or the site changed its layout.`,
              "submit_failed",
            );
          }
        }
      }
    }

    // 5. Poll for the reply and stream changes.
    let text = "";
    let lastChangeAt = Date.now();
    while (Date.now() < deadline) {
      throwIfAborted(signal);
      await abortableSleep(pollMs, signal);
      snap = await snapshot();
      if (typeof snap?.url === "string" && snap.url.startsWith("chrome-error://")) {
        throw new GatewayError(502, `${adapter.name} stopped loading (browser error page).`, "site_unreachable");
      }
      const next = snap.text === baselineText ? "" : snap.text || "";
      if (next !== text) {
        const delta = appendedDelta(text, next);
        text = next;
        if (delta) {
          onDelta(delta);
        }
        lastChangeAt = Date.now();
      }
      if (text) {
        const stableFor = Date.now() - lastChangeAt;
        if (!snap.streaming && stableFor >= settleMs) {
          return text;
        }
        if (stableFor >= stuckLimitMs) {
          return text;
        }
      }
    }

    if (text) {
      return text; // Timeout reached while text was still arriving: return what we have.
    }
    throw new GatewayError(
      504,
      `${adapter.name} did not answer within ${Math.round(timeoutMs / 1000)} seconds. You may be signed out, rate-limited, or the page layout changed.`,
      "provider_timeout",
    );
  } finally {
    if (sessionId) {
      await browser.detach(sessionId);
    }
    await browser.closeTarget(targetId);
  }
}
