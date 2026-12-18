/**
 * ZeroToken Hub — Web UI model helpers, chat model picker and Ask Once chips.
 * Uses core.js; provider cards and status refresh live in providers.js.
 */
import {
  $,
  $$,
  STATUS_TEXT,
  STATUS_CLASS,
  AVAILABLE_STATUSES,
  state,
} from "./core.js";



/* ========================================================================== */
/* 3. Status rendering                                                        */
/* ========================================================================== */

function allModels() {
  return (
    state.status?.providers.flatMap((provider) =>
      provider.models.map((model) => ({ ...model, provider })),
    ) ?? []
  );
}

function modelInfo(modelId) {
  return allModels().find((model) => model.id === modelId) ?? null;
}

function providerById(id) {
  return state.status?.providers.find((provider) => provider.id === id) ?? null;
}

function resolveAlias(name) {
  let target = name;
  const aliases = state.config?.aliases ?? {};
  for (let depth = 0; depth < 5; depth += 1) {
    if (Object.prototype.hasOwnProperty.call(aliases, target)) {
      target = aliases[target];
    } else {
      break;
    }
  }
  return target;
}

function isSelectable(modelId) {
  if (modelId === "auto") {
    return true;
  }
  const target = resolveAlias(modelId);
  if (target === "auto") {
    return true;
  }
  const info = modelInfo(target);
  if (info) {
    return AVAILABLE_STATUSES.has(info.provider.status);
  }
  // A provider id alone selects its first model.
  const provider = providerById(target);
  return Boolean(provider && AVAILABLE_STATUSES.has(provider.status));
}

function modelDisplayName(modelId) {
  if (modelId === "auto") {
    return "Auto";
  }
  const target = resolveAlias(modelId);
  const info = modelInfo(target) ?? modelInfo(modelId);
  if (info) {
    return `${info.provider.name} · ${info.name}`;
  }
  const provider = providerById(target);
  if (provider) {
    return `${provider.name} · ${provider.models[0]?.name ?? "default"}`;
  }
  return target;
}

function renderBrowserPill() {
  const status = state.status;
  const pill = $("#browser-pill");
  const text = $("#browser-pill-text");
  if (!status) {
    return;
  }
  if (status.browser.connected) {
    pill.classList.add("pill-online");
    pill.classList.remove("pill-offline");
    text.textContent = `Browser: connected`;
    pill.setAttribute("data-tip", `Debug browser connected (${status.browser.browser || "Chrome"}). Click to check again.`);
  } else {
    pill.classList.remove("pill-online");
    pill.classList.add("pill-offline");
    text.textContent = "Browser: not running";
    pill.setAttribute("data-tip", "The debug browser is not reachable. Start it with “npm run chrome”, then click here.");
  }
}

function renderChatModels() {
  const select = $("#chat-model");
  if (!state.status) {
    return;
  }
  const previous = select.value;
  select.innerHTML = "";

  const auto = document.createElement("option");
  auto.value = "auto";
  auto.textContent = "Auto — best available";
  select.appendChild(auto);

  const aliases = Object.keys(state.config?.aliases ?? {});
  if (aliases.length) {
    const group = document.createElement("optgroup");
    group.label = "Aliases";
    for (const alias of aliases) {
      const option = document.createElement("option");
      option.value = alias;
      option.textContent = `${alias} → ${resolveAlias(alias)}`;
      if (!isSelectable(alias)) {
        option.disabled = true;
        option.textContent += " (unavailable)";
      }
      group.appendChild(option);
    }
    select.appendChild(group);
  }

  const status = state.status;
  const ordered = [...status.providers].sort((a, b) => Number(a.experimental) - Number(b.experimental));
  for (const provider of ordered) {
    const group = document.createElement("optgroup");
    const label = STATUS_TEXT[provider.status] ?? provider.status;
    group.label = provider.kind === "local" ? `${provider.name}` : `${provider.name} — ${label}`;
    let anyEnabled = false;
    for (const model of provider.models) {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.name;
      if (!AVAILABLE_STATUSES.has(provider.status)) {
        option.disabled = true;
        option.textContent += ` (${label})`;
      } else {
        anyEnabled = true;
      }
      group.appendChild(option);
    }
    if (group.children.length) {
      if (!anyEnabled && provider.kind === "dom" && provider.needsLogin) {
        // Still show unavailable providers so users know what exists.
        group.label = `${provider.name} — ${STATUS_TEXT[provider.status] ?? provider.status}`;
      }
      select.appendChild(group);
    }
  }

  const wanted = previous || state.config?.defaultModel || "auto";
  const optionExists = $$("option", select).some((option) => option.value === wanted && !option.disabled);
  select.value = optionExists ? wanted : "auto";
  updateChatModelNote();
}

function updateChatModelNote() {
  const select = $("#chat-model");
  const note = $("#chat-model-note");
  const value = select.value || "auto";
  if (value === "auto") {
    const target = resolveAlias("auto");
    note.textContent =
      target === "auto"
        ? "Picks the first signed-in site, otherwise Playground, otherwise the Demo model."
        : `Alias for ${target}.`;
    return;
  }
  if (Object.prototype.hasOwnProperty.call(state.config?.aliases ?? {}, value)) {
    note.textContent = `Alias for ${resolveAlias(value)}.`;
    return;
  }
  const info = modelInfo(value) ?? modelInfo(resolveAlias(value));
  const provider = info?.provider ?? providerById(resolveAlias(value));
  if (!provider) {
    note.textContent = "";
    return;
  }
  const parts = [];
  if (provider.description) {
    parts.push(provider.description);
  }
  if (provider.kind === "dom" && provider.needsLogin && provider.status === "logged-out") {
    parts.push("Not signed in: open this site in the debug browser first.");
  }
  if (provider.experimental) {
    parts.push("Experimental site profile: the page layout can change.");
  }
  note.textContent = parts.join(" ");
}

function defaultAskSelection() {
  const models = allModels();
  const available = models.filter((model) => AVAILABLE_STATUSES.has(model.provider.status));
  const picked = [];
  const add = (model) => {
    if (model && picked.length < state.config.limits.maxAskOnceModels && !picked.includes(model.id)) {
      picked.push(model.id);
    }
  };
  // Signed-in sites first, then the playground, then the demo model.
  for (const model of available) {
    if (model.provider.experimental) {
      add(model);
    }
  }
  for (const model of available) {
    if (!model.provider.experimental && model.provider.id !== "demo") {
      add(model);
    }
  }
  for (const model of available) {
    if (model.provider.id === "demo") {
      add(model);
    }
  }
  return picked;
}

function renderAskModels() {
  const container = $("#ask-models");
  if (!state.status) {
    return;
  }
  const limit = state.config.limits.maxAskOnceModels;
  $("#ask-limit").textContent = String(limit);

  const models = allModels();
  const selectableIds = new Set(models.filter((model) => AVAILABLE_STATUSES.has(model.provider.status)).map((model) => model.id));
  // Drop selections that are not available any more.
  for (const id of [...state.ask.selected]) {
    if (!selectableIds.has(id)) {
      state.ask.selected.delete(id);
    }
  }
  if (!state.ask.touched && state.ask.selected.size === 0) {
    for (const id of defaultAskSelection()) {
      state.ask.selected.add(id);
    }
  }

  container.innerHTML = "";
  for (const provider of state.status.providers) {
    for (const model of provider.models) {
      const available = AVAILABLE_STATUSES.has(provider.status);
      const chip = document.createElement("label");
      chip.className = `model-chip${available ? "" : " is-unavailable"}`;
      chip.setAttribute(
        "data-tip",
        available ? `${provider.name}: ${provider.description || "Ready"}` : `${provider.name} is not available: ${STATUS_TEXT[provider.status]}.`,
      );
      const dot = document.createElement("span");
      dot.className = `chip-dot ${STATUS_CLASS[provider.status] ?? ""}`;
      dot.setAttribute("aria-hidden", "true");
      if (!available) {
        dot.classList.add("st-offline");
      }

      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = model.id;
      input.checked = state.ask.selected.has(model.id);
      input.disabled = !available;
      input.setAttribute("aria-label", `${provider.name} ${model.name}`);

      const check = document.createElement("span");
      check.className = "check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = "✓";

      const text = document.createElement("span");
      text.textContent = provider.id === "demo" || !provider.experimental ? `${provider.name.replace(/ \(.*\)$/, "")} · ${model.name}` : provider.name;

      chip.append(input, dot, check, text);
      container.appendChild(chip);
    }
  }
}

export {
  allModels,
  modelInfo,
  providerById,
  resolveAlias,
  isSelectable,
  modelDisplayName,
  renderBrowserPill,
  renderChatModels,
  updateChatModelNote,
  defaultAskSelection,
  renderAskModels,
};
