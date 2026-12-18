/**
 * Grok (web) — experimental site profile.
 * Drives grok.com in the debug browser.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "grok-web",
  name: "Grok (web)",
  vendor: "xAI",
  siteUrl: "https://grok.com/",
  loginUrl: "https://grok.com/",
  cookieDomains: ["grok.com", "x.ai"],
  loginCookies: ["sso", "sso-rw"],
  submitMode: "auto",
  selectors: {
    input: ["textarea[aria-label*='Grok']", "div.tiptap[contenteditable='true']", "div[contenteditable='true']", "textarea"],
    response: ["[data-role='assistant'] .prose", "[data-role='assistant']", "div.prose", "[class*='assistant']"],
    streaming: ["button[aria-label*='Stop']"],
    submit: ["button[type='submit'][aria-label*='Submit']", "button[aria-label*='Submit']"],
  },
  models: [{ id: "default", name: "Grok (site default model)", contextWindow: 128000 }],
});
