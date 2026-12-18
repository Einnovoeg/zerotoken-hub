/**
 * Qwen Chat (web) — experimental site profile.
 * Drives chat.qwen.ai in the debug browser.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "qwen-web",
  name: "Qwen Chat (web)",
  vendor: "Alibaba",
  siteUrl: "https://chat.qwen.ai/",
  loginUrl: "https://chat.qwen.ai/",
  cookieDomains: ["qwen.ai", "qianwen.com"],
  loginCookies: [],
  submitMode: "auto",
  selectors: {
    input: ["textarea[placeholder]", "textarea", "div[contenteditable='true']"],
    response: ["div[class*='markdown']", "div[class*='qwen-markdown']"],
    streaming: ["button[aria-label*='Stop']", "div[class*='stop']"],
    submit: ["button#send-message-button", "button[aria-label*='Send']"],
  },
  models: [{ id: "default", name: "Qwen (site default model)", contextWindow: 128000 }],
});
