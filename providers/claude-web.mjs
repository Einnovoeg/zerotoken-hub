/**
 * Claude (web) — experimental site profile.
 * Drives claude.ai/new in the debug browser. Update selectors if Anthropic
 * changes the page layout.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "claude-web",
  name: "Claude (web)",
  vendor: "Anthropic",
  siteUrl: "https://claude.ai/new",
  loginUrl: "https://claude.ai/login",
  newChatUrl: "https://claude.ai/new",
  cookieDomains: ["claude.ai"],
  loginCookies: ["sessionKey"],
  submitMode: "auto",
  selectors: {
    input: ["div.ProseMirror[contenteditable='true']", "div[contenteditable='true']"],
    response: [
      "[data-testid='assistant-message'] .standard-markdown",
      "[data-testid='assistant-message']",
      "div.font-claude-response",
      "div.font-claude-message",
    ],
    streaming: ["button[aria-label='Stop Response']", "button[aria-label*='Stop']"],
    submit: ["button[aria-label='Send message']", "button[aria-label='Send Message']", "button[data-testid='send-button']"],
  },
  models: [{ id: "default", name: "Claude (site default model)", contextWindow: 200000 }],
});
