/**
 * ZeroToken Hub — Web UI provider cards and status refresh.
 * Uses core.js and the pickers exported by status.js.
 */
import {
  $,
  STATUS_TEXT,
  STATUS_CLASS,
  STATUS_TIP,
  state,
  formatDate,
  toast,
  apiJson,
} from "./core.js";
import { renderBrowserPill, renderChatModels, renderAskModels } from "./status.js";

function providerBadge(provider) {
  if (provider.kind === "local") {
    return { text: "Built-in · local", experimental: false };
  }
  if (!provider.needsLogin) {
    return { text: "Built-in · browser test site", experimental: false };
  }
  return { text: "Site · experimental", experimental: true };
}

function cookieExpiryText(provider) {
  if (provider.status !== "logged-in" && provider.status !== "maybe") {
    return "";
  }
  if (provider.expiresAt) {
    return `Earliest tracked cookie expires ${formatDate(provider.expiresAt)}`;
  }
  if (provider.cookieCount > 0) {
    return "Session cookies only (they end when the browser closes)";
  }
  return "";
}

function providerCard(provider) {
  const card = document.createElement("article");
  card.className = "card provider-card";

  const head = document.createElement("header");
  head.className = "provider-head";

  const logo = document.createElement("div");
  logo.className = "provider-logo";
  logo.setAttribute("aria-hidden", "true");
  logo.textContent = (provider.name.match(/[A-Za-z0-9]/)?.[0] ?? "?").toUpperCase();

  const title = document.createElement("div");
  title.className = "provider-title";
  const h3 = document.createElement("h3");
  h3.textContent = provider.name;
  const vendor = document.createElement("span");
  vendor.className = "provider-vendor";
  vendor.textContent = provider.vendor || (provider.kind === "local" ? "ZeroToken Hub" : "");
  title.append(h3, vendor);

  const pill = document.createElement("span");
  pill.className = `status-pill ${STATUS_CLASS[provider.status] ?? ""}`;
  pill.textContent = STATUS_TEXT[provider.status] ?? provider.status;
  pill.setAttribute("data-tip", STATUS_TIP[provider.status] ?? "");
  pill.setAttribute("tabindex", "0");

  head.append(logo, title, pill);

  const desc = document.createElement("p");
  desc.className = "provider-desc";
  desc.textContent = provider.description || "";

  const meta = document.createElement("div");
  meta.className = "provider-meta";
  const badgeInfo = providerBadge(provider);
  const badge = document.createElement("span");
  badge.className = `badge${badgeInfo.experimental ? " experimental" : ""}`;
  badge.textContent = badgeInfo.text;
  badge.setAttribute(
    "data-tip",
    badgeInfo.experimental
      ? "Drives the normal website in your debug browser. Selectors can break when the site changes; fix them in providers/<id>.mjs."
      : "Ships with ZeroToken Hub and needs no selector maintenance.",
  );
  meta.appendChild(badge);
  const expiry = cookieExpiryText(provider);
  if (expiry) {
    const expiryEl = document.createElement("span");
    expiryEl.textContent = expiry;
    meta.appendChild(expiryEl);
  }

  const models = document.createElement("div");
  models.className = "provider-models";
  for (const model of provider.models) {
    const chip = document.createElement("span");
    chip.className = "model-pill";
    chip.textContent = model.id;
    chip.setAttribute("data-tip", `${model.name} · about ${Math.round(model.contextWindow / 1000)}k token context`);
    models.appendChild(chip);
  }

  const actions = document.createElement("footer");
  actions.className = "provider-actions";
  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "btn ghost small";
  if (!provider.loginUrl) {
    openButton.textContent = "No login needed";
    openButton.classList.add("is-disabled");
    openButton.setAttribute("aria-disabled", "true");
    openButton.setAttribute("data-tip", "This provider works without a site login.");
  } else if (!state.status.browser.connected) {
    openButton.textContent = "Open site ↗";
    openButton.classList.add("is-disabled");
    openButton.setAttribute("aria-disabled", "true");
    openButton.setAttribute("data-tip", "Start the debug browser first: npm run chrome");
  } else {
    openButton.textContent = "Open site ↗";
    openButton.setAttribute("data-tip", `Open ${provider.loginUrl} in a new tab of the debug browser`);
  }
  openButton.addEventListener("click", () => {
    if (openButton.classList.contains("is-disabled")) {
      return;
    }
    openProviderSite(provider);
  });
  actions.appendChild(openButton);
  if (provider.notes) {
    const note = document.createElement("span");
    note.className = "hint";
    note.textContent = provider.notes;
    actions.appendChild(note);
  }

  card.append(head, desc, meta, models, actions);
  return card;
}

function renderProviders() {
  const grid = $("#providers-grid");
  if (!state.status) {
    return;
  }
  grid.innerHTML = "";
  for (const provider of state.status.providers) {
    grid.appendChild(providerCard(provider));
  }
  const warnings = [...(state.status.warnings ?? [])];
  if (!state.status.browser.connected) {
    warnings.unshift(
      `The debug browser is not reachable at ${state.config.cdpUrl}. Run “npm run chrome” in a terminal to start it.`,
    );
  }
  const warnEl = $("#providers-warnings");
  if (warnings.length) {
    warnEl.textContent = warnings.join(" ");
    warnEl.classList.remove("is-hidden");
  } else {
    warnEl.classList.add("is-hidden");
  }
}

async function openProviderSite(provider) {
  try {
    await apiJson(`/api/providers/${provider.id}/open`, { method: "POST" });
    toast(`Opened ${provider.name} in the debug browser. Sign in there, then press Recheck.`);
  } catch (err) {
    toast(err.message || "Could not open the site.", true);
  }
}

async function refreshStatus({ refresh = false, quiet = false } = {}) {
  try {
    const status = await apiJson(`/api/status${refresh ? "?refresh=1" : ""}`);
    const fingerprint = JSON.stringify(status);
    state.status = status;
    if (fingerprint === state.statusFingerprint && !refresh) {
      return;
    }
    state.statusFingerprint = fingerprint;
    renderBrowserPill();
    renderChatModels();
    renderAskModels();
    renderProviders();
    if (refresh && !quiet) {
      toast("Status updated.");
    }
  } catch (err) {
    if (err.status === 401) {
      const pill = $("#browser-pill");
      pill.classList.remove("pill-online");
      pill.classList.add("pill-offline");
      $("#browser-pill-text").textContent = "Token needed";
      return;
    }
    if (!quiet) {
      toast(err.message || "Could not load status.", true);
    }
  }
}

export { openProviderSite, refreshStatus };
