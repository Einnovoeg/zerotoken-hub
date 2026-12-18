/**
 * ZeroToken Hub — Web UI Ask Once tab: fan-out cards and SSE event handling.
 */
import {
  $,
  $$,
  state,
  STATUS_CLASS,
  makeCopyButton,
  renderMarkdown,
  copyText,
  toast,
  formatMs,
  setStatus,
  ApiError,
  apiFetch,
} from "./core.js";
import { modelInfo, providerById, defaultAskSelection, renderAskModels } from "./status.js";
import { readSse } from "./chat.js";

/* ========================================================================== */
/* 5. Ask Once tab                                                            */
/* ========================================================================== */

function cancelAskIfRunning() {
  if (state.ask.controller) {
    state.ask.controller.abort();
  }
}

function setAskBusy(busy) {
  state.ask.busy = busy;
  $("#ask-send").disabled = busy;
  $("#ask-stop").classList.toggle("is-hidden", !busy);
  $("#ask-select-available").disabled = busy;
  $("#ask-clear").disabled = busy;
  if (busy) {
    for (const chip of $$("#ask-models input")) {
      chip.disabled = true;
    }
  } else {
    renderAskModels();
  }
}

function createResultCard(modelId, prompt) {
  const info = modelInfo(modelId);
  const provider = info?.provider ?? providerById(modelId.split("/")[0]);
  const card = document.createElement("article");
  card.className = "result-card is-streaming";
  card.dataset.model = modelId;

  const head = document.createElement("header");
  head.className = "result-head";
  const titleWrap = document.createElement("div");
  titleWrap.className = "result-title";
  const dot = document.createElement("span");
  dot.className = `chip-dot ${provider ? STATUS_CLASS[provider.status] ?? "" : ""}`;
  dot.setAttribute("aria-hidden", "true");
  const h3 = document.createElement("h3");
  h3.textContent = provider ? provider.name.replace(/ \(.*\)$/, "") : modelId;
  const sub = document.createElement("span");
  sub.className = "sub";
  sub.textContent = info?.name ?? modelId;
  h3.appendChild(sub);
  titleWrap.append(dot, h3);

  const copy = makeCopyButton();

  head.append(titleWrap, copy);

  const body = document.createElement("div");
  body.className = "result-body";
  body.textContent = "…";

  const meta = document.createElement("div");
  meta.className = "result-meta";
  const spinner = document.createElement("span");
  spinner.className = "spinner";
  const metaText = document.createElement("span");
  metaText.textContent = "Waiting for answer…";
  meta.append(spinner, metaText);

  card.append(head, body, meta);
  $("#ask-results").appendChild(card);

  const entry = { card, body, meta, metaText, spinner, copy, raw: "", prompt, finished: false };
  copy.addEventListener("click", () => copyText(entry.raw, "Answer copied."));
  state.ask.cards.set(modelId, entry);
  return entry;
}

function finishAskCard(entry, { ok, text, error, ms }) {
  if (entry.finished) {
    return;
  }
  entry.finished = true;
  entry.card.classList.remove("is-streaming");
  entry.spinner.remove();
  entry.copy.classList.remove("is-hidden");
  if (ok) {
    entry.raw = text || entry.raw;
    entry.body.classList.add("md");
    entry.body.innerHTML = renderMarkdown(entry.raw);
    entry.metaText.textContent = `Answered in ${formatMs(ms)}`;
  } else {
    entry.card.classList.add("is-error");
    entry.body.textContent = "";
    const errorEl = document.createElement("span");
    errorEl.className = "error-text";
    errorEl.textContent = error || "Request failed.";
    entry.body.appendChild(errorEl);
    entry.metaText.textContent = `Failed after ${formatMs(ms)}`;
  }
}

function askProgressStatus() {
  const cards = [...state.ask.cards.values()];
  const total = cards.length;
  const finished = cards.filter((card) => card.finished).length;
  if (finished < total) {
    setStatus("#ask-status", `${finished} of ${total} finished…`);
  } else {
    const failed = cards.filter((card) => card.card.classList.contains("is-error")).length;
    setStatus("#ask-status", failed ? `Finished with ${failed} error${failed === 1 ? "" : "s"}.` : `All ${total} models answered.`);
  }
}

function selectAvailableAskModels() {
  state.ask.touched = true;
  state.ask.selected = new Set(defaultAskSelection());
  renderAskModels();
}

async function sendAsk(promptText) {
  const prompt = String(promptText ?? "").trim();
  if (!prompt || state.ask.busy) {
    return;
  }
  const models = [...state.ask.selected];
  if (!models.length) {
    toast("Select at least one model first.", true);
    return;
  }
  if (!prompt) {
    toast("Type a question first.", true);
    return;
  }

  const resultsEl = $("#ask-results");
  resultsEl.innerHTML = "";
  state.ask.cards.clear();
  const controller = new AbortController();
  state.ask.controller = controller;
  setAskBusy(true);

  for (const modelId of models) {
    createResultCard(modelId, prompt);
  }
  setStatus("#ask-status", `Asking ${models.length} model${models.length === 1 ? "" : "s"}…`);

  let payloadError = null;
  try {
    const response = await apiFetch("/api/askonce", {
      method: "POST",
      body: { prompt, models, stream: true },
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
      const entry = state.ask.cards.get(event.model);
      if (!entry) {
        if (event.type === "all-done") {
          break;
        }
        continue;
      }
      if (event.type === "start") {
        entry.metaText.textContent = "Waiting for answer…";
      } else if (event.type === "delta") {
        entry.raw += event.text ?? "";
        entry.body.textContent = entry.raw;
      } else if (event.type === "done") {
        finishAskCard(entry, { ok: true, text: event.text, ms: event.ms });
        askProgressStatus();
      } else if (event.type === "error") {
        finishAskCard(entry, { ok: false, error: event.error, ms: event.ms });
        askProgressStatus();
      } else if (event.type === "all-done") {
        askProgressStatus();
        break;
      }
    }
  } catch (err) {
    if (err.name === "AbortError") {
      for (const entry of state.ask.cards.values()) {
        if (!entry.finished) {
          entry.card.classList.remove("is-streaming");
          entry.card.classList.add("is-error");
          if (!entry.raw) {
            entry.body.textContent = "";
            const stopped = document.createElement("span");
            stopped.className = "error-text";
            stopped.textContent = "Stopped.";
            entry.body.appendChild(stopped);
          }
          if (entry.spinner.isConnected) {
            entry.spinner.remove();
          }
          entry.metaText.textContent = "Stopped";
          entry.finished = true;
        }
      }
      setStatus("#ask-status", "Stopped.");
    } else {
      payloadError = err;
      for (const entry of state.ask.cards.values()) {
        if (!entry.finished) {
          finishAskCard(entry, { ok: false, error: err.message || "Request failed.", ms: 0 });
        }
      }
      setStatus("#ask-status", err.message || "Request failed.");
      if (err.status !== 401) {
        toast(err.message || "Ask Once failed.", true);
      }
    }
  } finally {
    state.ask.controller = null;
    setAskBusy(false);
    if (payloadError) {
      askProgressStatus();
    }
  }
}

export { sendAsk, cancelAskIfRunning, selectAvailableAskModels };
