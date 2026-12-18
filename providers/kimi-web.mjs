/**
 * Kimi (web) — experimental site profile.
 * Drives kimi.com (Moonshot AI) in the debug browser.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "kimi-web",
  name: "Kimi (web)",
  vendor: "Moonshot AI",
  siteUrl: "https://www.kimi.com/",
  loginUrl: "https://www.kimi.com/",
  cookieDomains: ["kimi.com", "moonshot.cn"],
  loginCookies: [],
  submitMode: "auto",
  selectors: {
    input: ["div[contenteditable='true']", "textarea"],
    response: ["div[class*='markdown']", "div[class*='segment-content']"],
    streaming: ["button[aria-label*='Stop']", "div[class*='stop']"],
    submit: ["button[aria-label*='Send']", "button[class*='send']"],
  },
  models: [{ id: "default", name: "Kimi (site default model)", contextWindow: 128000 }],
});
