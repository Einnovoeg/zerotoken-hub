/**
 * Doubao (web) — experimental site profile.
 * Drives doubao.com/chat in the debug browser.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "doubao-web",
  name: "Doubao (web)",
  vendor: "ByteDance",
  siteUrl: "https://www.doubao.com/chat/",
  loginUrl: "https://www.doubao.com/chat/",
  cookieDomains: ["doubao.com"],
  loginCookies: ["sessionid"],
  submitMode: "auto",
  selectors: {
    input: ["textarea[data-testid='chat_input_input']", "textarea", "div[contenteditable='true']"],
    response: ["div[data-testid='message_text_content']", "div[class*='markdown']"],
    streaming: ["button[aria-label*='Stop']", "[data-testid*='stop']"],
    submit: ["button[data-testid='chat_input_send_button']", "button[aria-label*='Send']"],
  },
  models: [{ id: "default", name: "Doubao (site default model)", contextWindow: 64000 }],
});
