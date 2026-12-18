/**
 * ZeroToken Hub — Web UI core: helpers, safe Markdown, clipboard and API access.
 * (Modules: core.js → status.js → app.js, loaded by index.html.)
 */


const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const STATUS_TEXT = {
  ready: "Ready",
  "logged-in": "Signed in",
  maybe: "Cookies found",
  "logged-out": "Not signed in",
  "browser-offline": "Browser offline",
};

const STATUS_CLASS = {
  ready: "st-ready",
  "logged-in": "st-logged-in",
  maybe: "st-maybe",
  "logged-out": "st-logged-out",
  "browser-offline": "st-offline",
};

const STATUS_TIP = {
  ready: "This provider works without a browser login.",
  "logged-in":
    "Hint: a known sign-in cookie for this site exists in the debug browser. Sessions can still expire and need a fresh login.",
  maybe:
    "Some cookies for this site exist, but no known sign-in cookie was found. The site may still work — try it.",
  "logged-out":
    "No cookies for this site exist in the debug browser. Start the browser, open the site, and sign in.",
  "browser-offline": "The gateway cannot reach the debug browser. Start it in a terminal with: npm run chrome",
};

const AVAILABLE_STATUSES = new Set(["ready", "logged-in", "maybe"]);

const state = {
  config: null,
  status: null,
  statusFingerprint: "",
  token: sessionStorage.getItem("zt_token") || "",
  chat: { messages: [], controller: null, busy: false },
  ask: { selected: new Set(), touched: false, controller: null, busy: false, cards: new Map() },
  toastTimer: null,
};

/* ========================================================================== */
/* 1. Helpers                                                                 */
/* ========================================================================== */

/** Inline SVG used for copy buttons (avoids font-dependent glyphs). */
function copyIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const back = document.createElementNS("http://www.w3.org/2000/svg", "path");
  back.setAttribute("d", "M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z");
  const front = document.createElementNS("http://www.w3.org/2000/svg", "path");
  front.setAttribute("d", "M5 15V5a2 2 0 0 1 2-2h10");
  svg.append(back, front);
  return svg;
}

function makeCopyButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon-btn is-hidden";
  button.title = "Copy answer";
  button.setAttribute("aria-label", "Copy answer");
  button.appendChild(copyIcon());
  return button;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

/**
 * Safe, small Markdown subset: headings become bold lines, **bold**, `inline
 * code`, fenced code blocks and http(s) links. Everything is escaped first.
 */
function renderMarkdown(source) {
  const text = String(source ?? "");
  const parts = [];
  const fence = /```([^\n`]*)\n([\s\S]*?)```/g;
  let cursor = 0;
  let match;
  while ((match = fence.exec(text))) {
    if (match.index > cursor) {
      parts.push({ type: "text", value: text.slice(cursor, match.index) });
    }
    parts.push({ type: "code", value: match[2].replace(/\n$/, "") });
    cursor = fence.lastIndex;
  }
  if (cursor < text.length) {
    parts.push({ type: "text", value: text.slice(cursor) });
  }
  return parts
    .map((part) => {
      if (part.type === "code") {
        return `<pre><code>${escapeHtml(part.value)}</code></pre>`;
      }
      let html = escapeHtml(part.value);
      html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
      html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      html = html.replace(/^#{1,6}\s+(.+)$/gm, '<strong class="md-h">$1</strong>');
      html = html.replace(
        /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
      );
      return html
        .split(/\n{2,}/)
        .map((block) => `<p>${block.replace(/\n/g, "<br>")}</p>`)
        .join("");
    })
    .join("");
}

async function copyText(text, successMessage = "Copied to the clipboard.") {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const helper = document.createElement("textarea");
      helper.value = text;
      helper.setAttribute("readonly", "");
      helper.style.position = "fixed";
      helper.style.opacity = "0";
      document.body.appendChild(helper);
      helper.select();
      document.execCommand("copy");
      helper.remove();
    }
    toast(successMessage);
  } catch {
    toast("Copy failed. Select the text and copy it manually.", true);
  }
}

function toast(message, isError = false) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.toggle("error", Boolean(isError));
  el.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function formatMs(ms) {
  const value = Number(ms) || 0;
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
}

function formatDate(ms) {
  try {
    return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return "";
  }
}

function setStatus(selector, text) {
  const el = $(selector);
  if (el) {
    el.textContent = text || "";
  }
}

/* ========================================================================== */
/* 2. API access and gateway token                                            */
/* ========================================================================== */

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function authHeaders() {
  return state.token ? { Authorization: `Bearer ${state.token}` } : {};
}

async function apiFetch(path, { method = "GET", body, signal } = {}) {
  const headers = { ...authHeaders() };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  if (response.status === 401) {
    openTokenDialog(
      state.token
        ? "That token was not accepted. Enter the gateway token to continue."
        : "This gateway requires a token. Enter it to continue.",
    );
  }
  return response;
}

async function apiJson(path, options = {}) {
  const response = await apiFetch(path, options);
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new ApiError(payload?.error?.message || `Request failed (HTTP ${response.status}).`, response.status);
  }
  return payload;
}

function openTokenDialog(message) {
  const dialog = $("#token-dialog");
  const error = $("#token-error");
  if (message) {
    error.textContent = message;
    error.classList.remove("is-hidden");
  } else {
    error.classList.add("is-hidden");
  }
  $("#token-input").value = state.token;
  if (!dialog.open) {
    dialog.showModal();
  }
  setTimeout(() => $("#token-input").focus(), 30);
}

function updateTokenNote() {
  const note = $("#api-token-note");
  if (!state.config) {
    return;
  }
  if (state.config.tokenRequired) {
    note.textContent = state.token
      ? "Required — saved in this browser tab."
      : "Required — not entered yet. Press “Set token” or reload the page.";
  } else {
    note.textContent = "Not required (this computer only). OpenAI clients may send any non-empty key.";
  }
}

export {
  $,
  $$,
  STATUS_TEXT,
  STATUS_CLASS,
  STATUS_TIP,
  AVAILABLE_STATUSES,
  state,
  copyIcon,
  makeCopyButton,
  escapeHtml,
  renderMarkdown,
  copyText,
  toast,
  formatMs,
  formatDate,
  setStatus,
  ApiError,
  authHeaders,
  apiFetch,
  apiJson,
  openTokenDialog,
  updateTokenNote,
};
