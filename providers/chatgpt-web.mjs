/**
 * ChatGPT (web) — experimental site profile.
 *
 * The gateway drives the normal chat page in your debug browser, so the site
 * decides which model answers. If OpenAI changes the page layout, update the
 * selectors here; nothing else needs to change.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "chatgpt-web",
  name: "ChatGPT (web)",
  vendor: "OpenAI",
  siteUrl: "https://chatgpt.com/",
  loginUrl: "https://chatgpt.com/",
  cookieDomains: ["chatgpt.com", "openai.com"],
  loginCookies: ["__Secure-next-auth.session-token", "__Secure-authjs.session-token"],
  submitMode: "auto",
  selectors: {
    input: ["#prompt-textarea", "div.ProseMirror[contenteditable='true']", "div[contenteditable='true']"],
    response: ["[data-message-author-role='assistant'] .markdown", "[data-message-author-role='assistant']"],
    streaming: ["[data-testid='stop-button']", "button[aria-label*='Stop']"],
    submit: ["#composer-submit-button", "[data-testid='send-button']", "button[aria-label='Send prompt']"],
  },
  models: [{ id: "default", name: "ChatGPT (site default model)", contextWindow: 128000 }],
});
