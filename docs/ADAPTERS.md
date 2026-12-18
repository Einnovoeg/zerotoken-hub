# Writing Provider Adapters

A provider adapter tells ZeroToken Hub where a model lives and how to get an answer from it. Every adapter is **one file in `providers/`**. The gateway loads all `.mjs` files in that folder at startup, so adding a provider never requires changing the gateway.

A broken adapter file is skipped with a warning (shown in the Providers tab and at startup); the other providers keep working.

There are two adapter kinds:

- **`dom`** (site providers): drives a normal web chat page in the debug browser. Use `defineSite()` from `lib/dom-adapter.mjs`.
- **`local`**: computes answers inside the gateway process, with no browser. Export a plain object with a `chat()` function (see the end of this guide).

## 1. A minimal site adapter

```js
// providers/my-site.mjs
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "my-site",                       // lowercase letters, digits, dashes; used in model ids
  name: "My Site",                     // shown in the UI and in model names
  vendor: "Example",                   // shown under the name
  description: "One sentence shown on the provider card and model picker.",
  siteUrl: "https://chat.example.com/",
  loginUrl: "https://chat.example.com/login",
  cookieDomains: ["example.com"],      // used for the session hint and expiry
  loginCookies: [],                    // cookie names that prove a sign-in, if you know them
  submitMode: "auto",                  // "auto" | "enter" | "click"
  settleMs: 1500,                      // optional: how long the reply must stay unchanged
  selectors: {
    input: ["textarea", "div[contenteditable='true']"],
    response: ["div.markdown", "[data-role='assistant']"],
    streaming: ["button[aria-label*='Stop']"],
    submit: ["button[type='submit']"],
  },
  models: [{ id: "default", name: "Site default model", contextWindow: 32000 }],
});
```

The adapter can also be a factory that receives the runtime config, which is how the built-in Playground provider knows the gateway port:

```js
export default function myAdapter({ config }) {
  return defineSite({ /* ... */ siteUrl: `http://127.0.0.1:${config.port}/...` });
}
```

## 2. Field reference

| Field | Required | Meaning |
| ----- | -------- | ------- |
| `id` | yes | Provider id. Model ids become `<id>/<model id>`. |
| `name` | yes | Display name. |
| `vendor` | no | Company or project shown under the name. |
| `description` | no | Short explanation shown on cards and in the model picker. |
| `notes` | no | Extra line shown on the provider card. |
| `siteUrl` | yes | The chat page. Must be `http(s)`. |
| `loginUrl` | no | Page opened by "Open site". Defaults to `siteUrl`. |
| `newChatUrl` | no | Page opened for each request (a fresh chat). Defaults to `siteUrl`. |
| `needsLogin` | no | Set to `false` for a local page that needs no account (like Playground). Defaults to `true`. |
| `experimental` | no | Defaults to `true`. Built-in providers set `false`. |
| `cookieDomains` | no | Domains whose cookies count as "this site's cookies" for the session hint. Subdomains match. |
| `loginCookies` | no | Cookie names that strongly indicate a signed-in session. If none match but other site cookies exist, the status is "Cookies found" instead of "Signed in". |
| `submitMode` | no | `enter` presses Enter only. `click` clicks a selector from `selectors.submit`. `auto` (default) presses Enter, then clicks a submit selector if the message box still contains the text and no reply has started. |
| `settleMs` | no | Per-provider override for the settle window (milliseconds). Useful for slow sites. |
| `selectors.input` | yes | Visible element(s) to type into. Tried in order. |
| `selectors.response` | yes | Assistant message element(s). The **last visible** match is read. Tried in order; the first selector with visible text wins. |
| `selectors.streaming` | no | Visible element(s) that exist only while the site is generating (usually a stop button). Used to know the answer is still running. |
| `selectors.submit` | no | Send button(s) for `click` mode and the `auto` fallback. |
| `models` | no | List of `{ id, name, contextWindow }`. Defaults to one model called `default`. |

All selector entries are CSS selector strings. You can give several fallbacks; they are tried from first to last.

### How a request runs

1. A new tab opens on `newChatUrl`.
2. The gateway waits (up to `timeouts.chatMs`) for a visible element matching `selectors.input`.
3. It scrolls to, clicks, focuses and selects the contents of the first visible input, then inserts the prompt text with `Input.insertText` (like pasting).
4. It submits according to `submitMode`.
5. Every `pollMs` it reads the page: the text of the last visible `selectors.response` element, and whether any `selectors.streaming` element is visible.
6. Text changes are sent as streaming deltas. When the reply is non-empty, not streaming, and unchanged for `settleMs`, the reply is complete. If a stop button stays visible while text has not changed for a longer time (5 × `settleMs` or 8 s), the reply is returned as-is.
7. The tab is closed.

If the last element matched by the first response selector has no text yet (for example a list that includes the user's own bubble), the next selector is tried, and so on. Put the most specific assistant selector first.

## 3. Finding selectors

1. Start the debug browser: `npm run chrome`.
2. Open the site and sign in.
3. Right-click the message box → **Inspect**. In the console of the site tab, test candidate selectors:

   ```js
   document.querySelectorAll("textarea, div[contenteditable='true']")
   document.querySelectorAll("…your response selector…")       // must return assistant messages only
   document.querySelectorAll("…your stop-button selector…")    // should appear only while generating
   ```

4. Prefer stable hooks: `data-testid`, `aria-label`, semantic custom elements (`model-response`, `message-content`), role attributes. Avoid class names that look generated (`css-1x2y3z`).
5. Send a message manually on the site and confirm the selector picks the **assistant's** reply and not your own message or the page header.

### Debugging a provider in the gateway

- `GET /api/status?refresh=1` shows the cookie hint for each provider.
- Send a chat request for just that provider and read the error message; each failure names the step that failed (`composer_not_found`, `submit_failed`, `provider_timeout`, `site_login_required`, …).
- Failures do not leave tabs open. If you want to watch the page while a request runs, open the same page in another tab of the debug browser.
- The built-in Playground adapter (`providers/playground.mjs`) is a complete working example. The page it drives lives in `ui/mock-chat.*`.

## 4. Cookie hints (status detection)

The Providers tab shows one of:

| Status | Meaning |
| ------ | ------- |
| `ready` | Local provider, or a site provider with `needsLogin: false` while the browser is running. |
| `logged-in` | At least one cookie named in `loginCookies` exists for `cookieDomains`. |
| `maybe` (shown as "Cookies found") | Other cookies exist for the site, but no known sign-in cookie matched. The site may still work. |
| `logged-out` | No cookies exist for the site. Requests fail fast with `site_login_required`. |
| `browser-offline` | The debug browser cannot be reached. |

These are hints, not proof. If you know the site's real session cookie name, add it to `loginCookies`; otherwise leave the list empty and the provider will show "Cookies found" after you sign in, which still lets requests run. The expiry line uses the cookie's expiry date when the browser reports one.

## 5. Local providers

A local provider runs in the gateway process. It needs no browser and is never `experimental`.

```js
// providers/echo.mjs
export default {
  id: "echo",
  name: "Echo (local)",
  kind: "local",
  vendor: "Example",
  description: "Repeats your message.",
  models: [{ id: "echo", name: "Echo", contextWindow: 8192 }],

  /**
   * @param {{ messages: {role: string, content: string}[], prompt: string, model: string, signal?: AbortSignal, onDelta: (text: string) => void }} params
   * @returns {Promise<string>} the full answer text
   */
  async chat({ messages, prompt, onDelta }) {
    const answer = `You said: ${prompt}`;
    onDelta(answer);
    return answer;
  },
};
```

`messages` is the normalized OpenAI message list; `prompt` is the flattened prompt that DOM providers would type. The function must call `onDelta` for each piece (streaming) and return the complete text. Throw an `Error` with `name = "AbortError"` if `signal` aborts.

`providers/demo.mjs` is a full example of a local provider that streams word by word.

## 6. Checking your adapter

1. Restart the gateway (`node server.mjs`). Startup prints how many providers loaded and lists any file that failed validation with the reason.
2. Check that the model is listed: open `GET http://127.0.0.1:3001/v1/models` in a browser or any HTTP client and look for the new id.
3. Chat with it:

   ```bash
   curl http://127.0.0.1:3001/v1/chat/completions \
     -H "Content-Type: application/json" \
     -d '{"model":"my-site/default","messages":[{"role":"user","content":"Hello"}]}'
   ```

4. Check the Providers tab: the new card should show its status and an **Open site** button.

## 7. Sharing a provider fix

When you repair selectors for a site, please send a pull request with:

- the changed file(s) in `providers/`
- the date you tested it and which features you checked (chat, streaming, stop button, login hint)
- any site-specific note (for example "works when the site language is English" or "needs `submitMode: 'click'`")

If a site needs a completely different flow (for example calling an internal JSON API from inside the page instead of typing into the DOM), open an issue describing the requests the site makes so a new adapter kind can be designed.
