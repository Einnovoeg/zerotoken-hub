/**
 * Playground provider — a fake AI chat site served by ZeroToken Hub itself.
 *
 * It exists so the real browser path can be tried and tested without any
 * account: the gateway opens a tab at /mock/chat, types into the page, waits
 * for the page to "stream" a reply, and returns the text. If this provider
 * works, the browser connection and the DOM adapter engine are working.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default function playground({ config }) {
  const base = `http://127.0.0.1:${config.port}/mock/chat`;
  return defineSite({
    id: "playground-web",
    name: "Playground (built-in test site)",
    vendor: "ZeroToken Hub",
    description:
      "A small fake AI chat page served by this gateway. Try it to see the browser path work without any account.",
    notes: "Served locally at /mock/chat. No login needed.",
    experimental: false,
    needsLogin: false,
    siteUrl: base,
    loginUrl: null,
    newChatUrl: base,
    cookieDomains: [],
    loginCookies: [],
    submitMode: "enter",
    settleMs: 1200,
    selectors: {
      input: ["#composer"],
      response: ['[data-role="assistant"] .md'],
      streaming: ["#stop-button", '[aria-label="Stop generating"]'],
      submit: ["#send-button"],
    },
    models: [{ id: "playground-chat", name: "Playground Chat", contextWindow: 8192 }],
  });
}
