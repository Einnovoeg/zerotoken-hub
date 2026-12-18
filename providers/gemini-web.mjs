/**
 * Gemini (web) — experimental site profile.
 * Drives gemini.google.com/app in the debug browser.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "gemini-web",
  name: "Gemini (web)",
  vendor: "Google",
  siteUrl: "https://gemini.google.com/app",
  loginUrl: "https://gemini.google.com/app",
  cookieDomains: ["google.com"],
  loginCookies: ["__Secure-1PSID", "__Secure-3PSID"],
  submitMode: "auto",
  selectors: {
    input: [
      "div.ql-editor[contenteditable='true']",
      "rich-textarea div[contenteditable='true']",
      "textarea[placeholder*='Gemini']",
      "div[contenteditable='true']",
    ],
    response: [
      "model-response message-content .markdown",
      "model-response .markdown",
      "message-content .markdown",
      "model-response message-content",
    ],
    streaming: ["button[aria-label*='Stop']", "button.send-button.stop"],
    submit: ["button[aria-label='Send message']", "button.send-button"],
  },
  models: [{ id: "default", name: "Gemini (site default model)", contextWindow: 128000 }],
});
