/**
 * Perplexity (web) — experimental site profile.
 * Drives perplexity.ai in the debug browser. Answers include search results
 * rendered by the site itself.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "perplexity-web",
  name: "Perplexity (web)",
  vendor: "Perplexity AI",
  siteUrl: "https://www.perplexity.ai/",
  loginUrl: "https://www.perplexity.ai/",
  cookieDomains: ["perplexity.ai"],
  loginCookies: ["__Secure-next-auth.session-token", "__Secure-authjs.session-token"],
  submitMode: "auto",
  selectors: {
    input: ["div#ask-input[contenteditable='true']", "textarea#ask-input", "textarea"],
    response: ["div[class*='prose']", "div[class*='markdown']"],
    streaming: ["button[aria-label*='Stop']"],
    submit: ["button[aria-label*='Submit']", "button[type='submit']"],
  },
  models: [{ id: "default", name: "Perplexity (site default model)", contextWindow: 128000 }],
});
