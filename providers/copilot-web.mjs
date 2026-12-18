/**
 * Microsoft Copilot (web) — experimental site profile.
 * Drives copilot.microsoft.com in the debug browser.
 */
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "copilot-web",
  name: "Microsoft Copilot (web)",
  vendor: "Microsoft",
  siteUrl: "https://copilot.microsoft.com/",
  loginUrl: "https://copilot.microsoft.com/",
  cookieDomains: ["copilot.microsoft.com", "microsoft.com", "live.com"],
  loginCookies: [],
  submitMode: "auto",
  selectors: {
    input: ["textarea#userInput", "textarea", "div[contenteditable='true']"],
    response: ["div[data-content='ai-message']", "[data-testid='ai-message']", "div[class*='markdown']"],
    streaming: ["button[aria-label*='Stop']"],
    submit: ["button[aria-label*='Submit']", "button[title*='Submit']", "button[type='submit']"],
  },
  models: [{ id: "default", name: "Copilot (site default model)", contextWindow: 128000 }],
});
