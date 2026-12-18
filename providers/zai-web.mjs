/**
 * Z.ai / GLM (web) — experimental site profile.
 * Drives chat.z.ai in the debug browser. For chatglm.cn, copy this file and
 * change the id, URLs and cookie domains.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "zai-web",
  name: "Z.ai / GLM (web)",
  vendor: "Z.ai",
  siteUrl: "https://chat.z.ai/",
  loginUrl: "https://chat.z.ai/",
  cookieDomains: ["z.ai", "chatglm.cn", "bigmodel.cn"],
  loginCookies: [],
  submitMode: "auto",
  selectors: {
    input: ["textarea#chat-input", "textarea", "div[contenteditable='true']"],
    response: ["div[class*='markdown']", "div[class*='message-content']"],
    streaming: ["button[aria-label*='Stop']", "div[class*='stop']"],
    submit: ["button[aria-label*='Send']", "button[type='submit']"],
  },
  models: [{ id: "default", name: "GLM (site default model)", contextWindow: 128000 }],
});
