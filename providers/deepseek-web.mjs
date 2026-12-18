/**
 * DeepSeek (web) — experimental site profile.
 * Drives chat.deepseek.com in the debug browser.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "deepseek-web",
  name: "DeepSeek (web)",
  vendor: "DeepSeek",
  siteUrl: "https://chat.deepseek.com/",
  loginUrl: "https://chat.deepseek.com/",
  cookieDomains: ["deepseek.com"],
  loginCookies: ["ds_session_id", "HWSID", "uuid"],
  submitMode: "enter",
  selectors: {
    input: ["textarea#chat-input", "textarea[placeholder]", "textarea"],
    response: ["div.ds-markdown", "div[class*='ds-markdown']"],
    streaming: ["button[aria-label*='Stop']", "div[class*='stop-button']"],
    submit: ["div[role='button'][aria-label*='Send']", "button[aria-label*='Send']"],
  },
  models: [{ id: "default", name: "DeepSeek (site default model)", contextWindow: 64000 }],
});
