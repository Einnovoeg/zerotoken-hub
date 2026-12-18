/**
 * ZeroToken Hub — Web UI Chat tab: SSE reader, message rendering and streaming chat.
 */
import {
  $,
  state,
  makeCopyButton,
  renderMarkdown,
  copyText,
  toast,
  setStatus,
  ApiError,
  apiFetch,
} from "./core.js";
import { isSelectable, modelDisplayName } from "./status.js";



/* ========================================================================== */
/* 4. Chat tab                                                                */
/* ========================================================================== */

async function* readSse(response) {
  if (!response.body) {
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const dataLines = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim());
        if (!dataLines.length) {
          continue;
        }
        const data = dataLines.join("\n");
        if (data === "[DONE]") {
          continue;
        }
        try {
          yield JSON.parse(data);
        } catch {
          // Ignore malformed events from a broken connection.
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

function scrollChatToBottom() {
  const messages = $("#chat-messages");
  messages.scrollTop = messages.scrollHeight;
}

function clearEmptyState() {
  const empty = $("#chat-empty");
  if (empty) {
    empty.remove();
  }
}

function appendUserMessage(text) {
  clearEmptyState();
  const wrap = document.createElement("div");
  wrap.className = "msg msg-user";
  const bubble = document.createElement("div");
  bubble.className = "msg-bubble";
  bubble.textContent = text;
  wrap.appendChild(bubble);
  $("#chat-messages").appendChild(wrap);
  scrollChatToBottom();
}

function appendAssistantMessage(label) {
  clearEmptyState();
  const wrap = document.createElement("div");
  wrap.className = "msg msg-assistant";

  const head = document.createElement("div");
  head.className = "msg-head";
  const labelEl = document.createElement("span");
  labelEl.className = "msg-label";
  labelEl.textContent = label;
  const copy = makeCopyButton();
  head.append(labelEl, copy);

  const body = document.createElement("div");
  body.className = "msg-bubble md";

  wrap.append(head, body);
  $("#chat-messages").appendChild(wrap);
  scrollChatToBottom();

  const entry = { wrap, body, copy, labelEl, raw: "" };
  copy.addEventListener("click", () => copyText(entry.raw, "Answer copied."));
  return entry;
}

function updateAssistantMessage(entry, text) {
  entry.raw = text;
  entry.body.textContent = text;
  scrollChatToBottom();
}

function finishAssistantMessage(entry, text) {
  entry.raw = text;
  entry.body.innerHTML = renderMarkdown(text);
  entry.copy.classList.remove("is-hidden");
  scrollChatToBottom();
}

function removeAssistantMessage(entry) {
  entry.wrap.remove();
}

function appendChatNotice(text, isError = false) {
  clearEmptyState();
  const notice = document.createElement("div");
  notice.className = `notice${isError ? " error" : ""}`;
  notice.textContent = text;
  $("#chat-messages").appendChild(notice);
  scrollChatToBottom();
}

function setChatBusy(busy) {
  state.chat.busy = busy;
  $("#chat-send").disabled = busy;
  $("#chat-stop").classList.toggle("is-hidden", !busy);
  $("#chat-model").disabled = busy;
  $("#new-chat").disabled = busy;
}

function resetChat() {
  if (state.chat.busy) {
    return;
  }
  state.chat.messages = [];
  const container = $("#chat-messages");
  container.innerHTML = "";
  const empty = document.createElement("div");
  empty.className = "empty";
  empty.id = "chat-empty";
  empty.innerHTML = `
    <div class="empty-mark" aria-hidden="true">✦</div>
    <h2>Start a conversation</h2>
    <p class="hint">Pick a model on the left and type below. The built-in <strong>Demo</strong> and
    <strong>Playground</strong> models work right away. Sign in to other AI sites in the debug browser to
    use them too.</p>`;
  container.appendChild(empty);
  setStatus("#chat-status", "");
  $("#chat-input").focus();
}

async function sendChat(text) {
  const prompt = String(text ?? "").trim();
  if (!prompt || state.chat.busy) {
    return;
  }
  const select = $("#chat-model");
  const model = select.value || "auto";
  if (!isSelectable(model)) {
    toast("That model is not available right now. Pick another one, or start the debug browser.", true);
    return;
  }

  const label = modelDisplayName(model);
  const controller = new AbortController();
  state.chat.controller = controller;
  setChatBusy(true);

  appendUserMessage(prompt);
  state.chat.messages.push({ role: "user", content: prompt });
  const entry = appendAssistantMessage(label);
  setStatus("#chat-status", `Waiting for ${label}…`);

  let acc = "";
  let failed = false;
  try {
    const response = await apiFetch("/v1/chat/completions", {
      method: "POST",
      body: { model, messages: state.chat.messages, stream: true },
      signal: controller.signal,
    });
    if (!response.ok) {
      let message = `Request failed (HTTP ${response.status}).`;
      try {
        const payload = await response.json();
        message = payload?.error?.message || message;
      } catch {
        // keep default message
      }
      throw new ApiError(message, response.status);
    }
    for await (const event of readSse(response)) {
      if (event.error) {
        throw new ApiError(event.error.message || "The provider returned an error.", 502);
      }
      // Show the resolved model name when the request used "auto" or an alias.
      if (event.model && entry.labelEl.textContent === label) {
        entry.labelEl.textContent = modelDisplayName(event.model);
      }
      const delta = event.choices?.[0]?.delta?.content;
      if (delta) {
        if (!acc) {
          setStatus("#chat-status", `Streaming from ${label}…`);
        }
        acc += delta;
        updateAssistantMessage(entry, acc);
      }
    }
    if (!acc.trim()) {
      throw new ApiError("The model returned an empty answer.", 502);
    }
    finishAssistantMessage(entry, acc);
    state.chat.messages.push({ role: "assistant", content: acc });
    setStatus("#chat-status", "");
  } catch (err) {
    failed = true;
    if (err.name === "AbortError") {
      if (acc.trim()) {
        finishAssistantMessage(entry, acc);
        state.chat.messages.push({ role: "assistant", content: acc });
        appendChatNotice("Stopped. The partial answer was kept.");
      } else {
        removeAssistantMessage(entry);
        appendChatNotice("Stopped.");
      }
    } else {
      removeAssistantMessage(entry);
      state.chat.messages.pop(); // The failed user turn is not kept in history.
      appendChatNotice(err.message || "Request failed.", true);
    }
    setStatus("#chat-status", "");
  } finally {
    if (!failed) {
      // nothing else to do
    }
    state.chat.controller = null;
    setChatBusy(false);
    scrollChatToBottom();
  }
}

function autoGrow(textarea) {
  textarea.style.height = "auto";
  const max = 220;
  textarea.style.height = `${Math.min(textarea.scrollHeight, max)}px`;
  textarea.style.overflowY = textarea.scrollHeight > max ? "auto" : "hidden";
}

export { readSse, sendChat, resetChat, autoGrow };
