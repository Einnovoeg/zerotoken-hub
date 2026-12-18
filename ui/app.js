/**
 * ZeroToken Hub — Web UI entry: API snippets, tab switching, event wiring and startup.
 * Modules: core.js (helpers, API) → status.js (models, pickers) → providers.js (cards)
 *          and chat.js → askonce.js → app.js (this file).
 */
import {
  $,
  $$,
  state,
  copyText,
  toast,
  apiJson,
  openTokenDialog,
  updateTokenNote,
} from "./core.js";
import { renderAskModels, updateChatModelNote } from "./status.js";
import { refreshStatus } from "./providers.js";
import { autoGrow, resetChat, sendChat } from "./chat.js";
import { cancelAskIfRunning, selectAvailableAskModels, sendAsk } from "./askonce.js";

/* ========================================================================== */
/* 6. API tab snippets and event wiring                                       */
/* ========================================================================== */

function renderApiSnippets() {
  const origin = location.origin;
  const base = `${origin}/v1`;
  $("#api-base").textContent = base;

  const cont = "\\";
  const jsonHeader = '  -H "Content-Type: application/json"';
  const authHeader = state.config?.tokenRequired
    ? `\n  -H "Authorization: Bearer YOUR_GATEWAY_TOKEN" ${cont}`
    : "";
  const model =
    state.status?.providers.find((provider) => provider.id === "demo")?.models[0]?.id ?? "auto";

  $("#snippet-curl").textContent = [
    `curl ${base}/chat/completions ${cont}`,
    `${jsonHeader} ${cont}${authHeader}`,
    "  -d '{",
    '    "model": "auto",',
    '    "messages": [{ "role": "user", "content": "Hello!" }]',
    "  }'",
  ].join("\n");

  $("#snippet-stream").textContent = [
    `curl --no-buffer ${base}/chat/completions ${cont}`,
    `${jsonHeader} ${cont}${authHeader}`,
    "  -d '{",
    `    "model": "${model}",`,
    '    "messages": [{ "role": "user", "content": "Say hello" }],',
    '    "stream": true',
    "  }'",
  ].join("\n");

  $("#snippet-askonce").textContent = [
    `curl --no-buffer ${origin}/api/askonce ${cont}`,
    `${jsonHeader} ${cont}${authHeader}`,
    "  -d '{",
    '    "prompt": "What is 2 + 2?",',
    '    "models": ["demo/demo-chat", "playground-web/playground-chat"],',
    '    "stream": true',
    "  }'",
  ].join("\n");

  $("#snippet-python").textContent = `from openai import OpenAI

client = OpenAI(
    base_url="${base}",
    api_key="${state.config?.tokenRequired ? "YOUR_GATEWAY_TOKEN" : "zerotoken"}",
)
reply = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(reply.choices[0].message.content)`;
  updateTokenNote();
}

function switchTab(name) {
  for (const button of $$(".tab")) {
    const active = button.dataset.tab === name;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  }
  for (const panel of $$(".tab-panel")) {
    const active = panel.id === `tab-${name}`;
    panel.classList.toggle("is-active", active);
    panel.hidden = !active;
  }
  if (name === "providers" || name === "askonce") {
    refreshStatus({ quiet: true });
  }
}

function bindEvents() {
  // Tabs
  for (const button of $$(".tab")) {
    button.addEventListener("click", () => switchTab(button.dataset.tab));
  }

  // Top bar browser pill
  $("#browser-pill").addEventListener("click", () => refreshStatus({ refresh: true }));

  // Token dialog
  $("#token-form").addEventListener("submit", (event) => {
    event.preventDefault();
    state.token = $("#token-input").value.trim();
    sessionStorage.setItem("zt_token", state.token);
    $("#token-dialog").close();
    updateTokenNote();
    state.statusFingerprint = "";
    refreshStatus({ refresh: true, quiet: true });
  });
  $("#token-cancel").addEventListener("click", () => $("#token-dialog").close());
  $("#api-token-edit").addEventListener("click", () => openTokenDialog());

  // Chat
  const chatInput = $("#chat-input");
  chatInput.addEventListener("input", () => autoGrow(chatInput));
  chatInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $("#chat-form").requestSubmit();
    }
  });
  $("#chat-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const text = chatInput.value;
    if (!text.trim() || state.chat.busy) {
      return;
    }
    chatInput.value = "";
    autoGrow(chatInput);
    sendChat(text);
  });
  $("#chat-stop").addEventListener("click", () => state.chat.controller?.abort());
  $("#new-chat").addEventListener("click", resetChat);
  $("#chat-model").addEventListener("change", updateChatModelNote);
  for (const example of $$(".example")) {
    example.addEventListener("click", () => {
      chatInput.value = example.dataset.example || "";
      autoGrow(chatInput);
      chatInput.focus();
    });
  }

  // Ask Once
  const askInput = $("#ask-input");
  askInput.addEventListener("input", () => autoGrow(askInput));
  askInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      $("#ask-form").requestSubmit();
    }
  });
  $("#ask-models").addEventListener("change", (event) => {
    const input = event.target.closest("input[type='checkbox']");
    if (!input) {
      return;
    }
    state.ask.touched = true;
    const limit = state.config.limits.maxAskOnceModels;
    if (input.checked) {
      if (state.ask.selected.size >= limit) {
        input.checked = false;
        toast(`Pick up to ${limit} models at a time.`, true);
        return;
      }
      state.ask.selected.add(input.value);
    } else {
      state.ask.selected.delete(input.value);
    }
  });
  $("#ask-select-available").addEventListener("click", selectAvailableAskModels);
  $("#ask-clear").addEventListener("click", () => {
    state.ask.touched = true;
    state.ask.selected.clear();
    renderAskModels();
  });
  $("#ask-form").addEventListener("submit", (event) => {
    event.preventDefault();
    sendAsk(askInput.value);
  });
  $("#ask-stop").addEventListener("click", cancelAskIfRunning);

  // Providers
  $("#providers-refresh").addEventListener("click", () => refreshStatus({ refresh: true }));
  $("#copy-chrome-cmd").addEventListener("click", () => copyText($("#chrome-cmd").textContent, "Command copied."));

  // Copy buttons in the API tab
  for (const button of $$("[data-copy-target]")) {
    button.addEventListener("click", () => {
      const target = document.getElementById(button.dataset.copyTarget);
      if (target) {
        copyText(target.textContent || "", "Copied to the clipboard.");
      }
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refreshStatus({ quiet: true });
    }
  });
}

async function init() {
  bindEvents();
  try {
    state.config = await apiJson("/api/config");
  } catch (err) {
    toast(err.message || "Could not load the gateway configuration.", true);
    return;
  }
  $("#brand-sub").textContent = `v${state.config.version} · local gateway`;
  renderApiSnippets();

  if (state.config.tokenRequired && !state.token) {
    openTokenDialog("This gateway requires a token. Enter it to load status and chat.");
  }
  await refreshStatus({ refresh: true, quiet: true });

  setInterval(() => {
    if (!document.hidden) {
      refreshStatus({ quiet: true });
    }
  }, 20000);
}

init();
