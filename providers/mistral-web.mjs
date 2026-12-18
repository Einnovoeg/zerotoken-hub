/**
 * Mistral Le Chat (web) — experimental site profile.
 * Drives chat.mistral.ai in the debug browser.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "mistral-web",
  name: "Mistral Le Chat (web)",
  vendor: "Mistral AI",
  siteUrl: "https://chat.mistral.ai/chat",
  loginUrl: "https://chat.mistral.ai/chat",
  cookieDomains: ["mistral.ai"],
  loginCookies: [],
  submitMode: "auto",
  selectors: {
    input: ["textarea", "div[contenteditable='true']"],
    response: ["div[class*='prose']", "div[class*='markdown']"],
    streaming: ["button[aria-label*='Stop']"],
    submit: ["button[type='submit']", "button[aria-label*='Send']"],
  },
  models: [{ id: "default", name: "Le Chat (site default model)", contextWindow: 128000 }],
});
