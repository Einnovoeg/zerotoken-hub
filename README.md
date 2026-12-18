<img src="assets/icon.jpg" width="96" align="right" alt="ZeroToken Hub icon" />

# ZeroToken Hub

**Use the AI websites you are already signed in to through one local, OpenAI-compatible API and a multi-model chat UI. No API keys. No tokens. No dependencies.**

ZeroToken Hub is a small, self-hosted gateway that connects to a debug browser on your computer, drives the normal web chat pages you are signed in to (ChatGPT, Claude, Gemini, and more), and exposes every one of them as an OpenAI-style model. It also has a polished Web UI with a **Chat** tab and an **Ask Once** tab that asks several models the same question side by side.

It is an independent, clean-room expansion of the concept behind [OpenClaw Zero Token](https://github.com/linuxhsj/openclaw-zero-token) (MIT). Instead of forking a large monorepo, ZeroToken Hub is one small Node.js process with **zero runtime dependencies**, a **one-file provider SDK**, and **no credential storage on disk**.

## What makes it different

| Typical setup | ZeroToken Hub |
| ------------- | ------------- |
| Buy API tokens for each provider | Uses the sessions you already have in your browser |
| Huge fork with a build step | One Node.js process, no `npm install` packages, no build |
| Cookies and bearer tokens saved in `auth.json` | Nothing is saved on disk; the browser keeps its own cookies |
| A new provider touches many core files | A new provider is one file in `providers/` |
| One model at a time | AskOnce sends one prompt to up to 8 models at once |
| Web UI only | Web UI **and** an OpenAI-compatible HTTP API for any client |

## Features

- **Chat** with any configured model from the Web UI. Answers stream in, Markdown is rendered safely, and every answer has a copy button.
- **Ask Once**: pick several models, ask one question, and watch every answer stream into its own card with latency and clear error messages.
- **Providers** tab: see which sites you are signed in to (cookie-based hints with expiry), and open any login page in the debug browser with one click.
- **OpenAI-compatible API**: `GET /v1/models` and `POST /v1/chat/completions` (JSON and Server-Sent Events). Point any OpenAI client at `http://127.0.0.1:3001/v1`.
- **Model aliases and `auto`**: name your own shortcuts in `config.json`; `auto` picks the first signed-in site, then the built-in Playground, then the Demo model.
- **Works right away**: the built-in **Demo** model needs no browser and no account. The built-in **Playground** provider is a fake chat page served by the gateway that proves the real browser path works end to end.
- **Tooltips on hover** for every interactive control, keyboard focus styles, responsive layout, dark theme.
- **Local-first security**: listens on `127.0.0.1` only by default, optional gateway token, DNS-rebinding protection, no CORS headers, strict Content-Security-Policy, fixed static-file allow-list, size limits.

## Requirements and dependencies

**Required**

- [Node.js](https://nodejs.org/) **22.4 or newer** (uses the built-in `WebSocket` and `fetch`).
- That is all. There are **no third-party npm packages**. You do not need to run `npm install`.

**Optional (for site providers and the Playground provider)**

- A Chromium-based browser: **Google Chrome, Chromium, Microsoft Edge or Brave**. The helper script finds it for you on macOS, Linux and Windows.
- No extra Playwright or Playwright browsers are needed; the gateway talks to the browser directly through the DevTools protocol.

**Optional**

- Any OpenAI-compatible client (for example the `openai` Python package, Chatbox, Continue, or plain `curl`) if you want to use the API instead of the Web UI.

## Quick start

1. **Start ZeroToken Hub**

   ```bash
   node server.mjs
   ```

   Or `npm start`. The gateway prints the Web UI address, by default <http://127.0.0.1:3001>.

2. **Open the Web UI** at <http://127.0.0.1:3001>.

   Press **Send** right away: the default model is `Auto`, which falls back to the built-in **Demo** model when no browser is running. You can also chat with the local Demo model and try the API with zero setup.

3. **Start the debug browser** (in a second terminal):

   ```bash
   node scripts/start-chrome.mjs
   ```

   Or `npm run chrome`. It opens Chrome, Chromium, Edge or Brave with a dedicated profile folder and a debugging port (`9222` by default).

4. **Sign in to the AI sites you use.** In the Web UI, open the **Providers** tab and press **Open site** on a provider card. Sign in in the browser window that opened. Do this for each site you want to use.

5. **Press Recheck** in the Providers tab, then go to **Chat** and pick a model (or use `Auto`). Done.

> **Why a separate browser profile?** Newer Chrome versions refuse to open a debug port on your normal profile, and one profile folder cannot be open in two browser windows at once. The launcher script keeps a dedicated profile under your user app-data folder. You can still stay signed in there between runs.

### Use it from an OpenAI-compatible client

```bash
curl http://127.0.0.1:3001/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "auto",
    "messages": [{ "role": "user", "content": "Hello!" }]
  }'
```

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:3001/v1", api_key="zerotoken")
reply = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(reply.choices[0].message.content)
```

See [docs/API.md](docs/API.md) for the full API reference.

## How it works

```text
┌──────────────────────────────┐        ┌───────────────────────────────┐
│  Web UI  (/ )                │        │  Any OpenAI-compatible client │
│  Chat · Ask Once · Providers │        │  curl · Python · Chatbox ...  │
└──────────────┬───────────────┘        └───────────────┬───────────────┘
               │  /api/status, /api/askonce             │  /v1/models, /v1/chat/completions
               └───────────────────┬────────────────────┘
                                   ▼
                    ┌──────────────────────────────┐
                    │  ZeroToken Hub (Node.js)     │
                    │  engine · adapters · gateway │
                    └───────┬───────────────┬──────┘
                            │               │
               local providers (Demo)      │  Chrome DevTools Protocol (127.0.0.1:9222)
                                           ▼
                         ┌──────────────────────────────────────┐
                         │  Debug browser (your own profile)    │
                         │  ┌────────────┐ ┌──────────────────┐ │
                         │  │ Playground │ │ ChatGPT · Claude │ │
                         │  │  (fake)    │ │ Gemini · ...     │ │
                         │  └────────────┘ └──────────────────┘ │
                         └──────────────────────────────────────┘
```

For a site request, the gateway:

1. opens a fresh tab on the provider's chat page in the debug browser;
2. focuses the message box and inserts the prompt with `Input.insertText`;
3. submits with Enter and, if needed, a click on the send button;
4. polls the page for the last assistant reply, detects the site's "stop generating" element, and emits text changes as streaming deltas;
5. closes the tab, whether the request succeeded, failed or was cancelled.

The browser sends the site's own cookies, so the gateway never needs to read, copy or store them. Earlier turns in an OpenAI `messages` array are flattened into a short transcript before typing, because each request uses a fresh tab.

## Providers

| Provider id | Site / source | Kind | Status in v1.0.0 |
| ----------- | ------------- | ---- | ---------------- |
| `demo` | Built-in canned model | Local | Works out of the box; verified |
| `playground-web` | `/mock/chat` fake chat page | Browser (DOM) | Verified end to end in headless Chrome |
| `chatgpt-web` | chatgpt.com | Browser (DOM) | Experimental, not verified live |
| `claude-web` | claude.ai | Browser (DOM) | Experimental, not verified live |
| `gemini-web` | gemini.google.com | Browser (DOM) | Experimental, not verified live |
| `grok-web` | grok.com | Browser (DOM) | Experimental, not verified live |
| `deepseek-web` | chat.deepseek.com | Browser (DOM) | Experimental, not verified live |
| `kimi-web` | kimi.com | Browser (DOM) | Experimental, not verified live |
| `qwen-web` | chat.qwen.ai | Browser (DOM) | Experimental, not verified live |
| `zai-web` | chat.z.ai (GLM) | Browser (DOM) | Experimental, not verified live |
| `doubao-web` | doubao.com | Browser (DOM) | Experimental, not verified live |
| `perplexity-web` | perplexity.ai | Browser (DOM) | Experimental, not verified live |
| `mistral-web` | chat.mistral.ai | Browser (DOM) | Experimental, not verified live |
| `copilot-web` | copilot.microsoft.com | Browser (DOM) | Experimental, not verified live |

**Experimental** means the provider drives the site's normal web page with CSS selectors in one small file (`providers/<id>.mjs`). Sites change their layout often. When one does, the fix is usually a few selector strings in that file (see [docs/ADAPTERS.md](docs/ADAPTERS.md)).

Model ids are `<provider>/<model>`, for example `demo/demo-chat`, `playground-web/playground-chat` or `chatgpt-web/default`. Real sites answer with whichever model your account has selected on that site.

## Configuration

Copy `config.example.json` to `config.json` (ignored by git) and edit it, or use environment variables.

| Setting | Env variable | Default | Notes |
| ------- | ------------ | ------- | ----- |
| `port` | `PORT` | `3001` | Port for the Web UI and API |
| `host` | `HOST` | `127.0.0.1` | Non-local hosts require a `token` |
| `cdpUrl` | `ZEROTOKEN_CDP_URL` | `http://127.0.0.1:9222` | Debug browser endpoint |
| `token` | `ZEROTOKEN_TOKEN` | empty | When set, `/api/*` and `/v1/*` need `Authorization: Bearer <token>` |
| `defaultModel` | — | `auto` | Model used when a request has no `model` |
| `aliases` | — | `{}` | Name → model id, for example `{"quick": "playground-web/playground-chat"}` |
| `allowRemoteCdp` | — | `false` | Allow a debugger on another machine (only if you trust the network) |
| `timeouts` | — | see example | `chatMs` (180000), `pollMs` (350), `settleMs` (1500), `detectMs` (4000) |

Custom config file: set `ZEROTOKEN_CONFIG=/path/to/config.json`.

If a gateway token is required, the Web UI shows a small dialog and keeps the token only in that browser tab (`sessionStorage`).

## Add your own provider

Drop a new `.mjs` file into `providers/` and restart the gateway. Nothing else needs to change.

```js
// providers/my-site.mjs
import { defineSite } from "../lib/dom-adapter.mjs";

export default defineSite({
  id: "my-site",
  name: "My Site",
  vendor: "Example",
  siteUrl: "https://chat.example.com/",
  loginUrl: "https://chat.example.com/login",
  cookieDomains: ["example.com"],
  loginCookies: [],
  submitMode: "auto",
  selectors: {
    input: ["textarea", "div[contenteditable='true']"],
    response: ["div.markdown", "[data-role='assistant']"],
    streaming: ["button[aria-label*='Stop']"],
    submit: ["button[type='submit']"],
  },
  models: [{ id: "default", name: "Site default", contextWindow: 32000 }],
});
```

Full guide, selector debugging tips and a local-provider example: [docs/ADAPTERS.md](docs/ADAPTERS.md).

## Project structure

```text
zerotoken-hub/
├── server.mjs                 CLI entry point (starts the gateway)
├── src/
│   ├── config.mjs             config loading, validation, security guards
│   ├── util.mjs               GatewayError, sleep helpers, ids, estimates
│   ├── cdp.mjs                zero-dependency Chrome DevTools Protocol client
│   ├── registry.mjs           provider loader, validation, model resolution
│   ├── engine.mjs             status detection, prompt building, chat routing
│   ├── openai.mjs             /v1/models and /v1/chat/completions (SSE + JSON)
│   ├── askonce.mjs            /api/askonce parallel fan-out
│   └── gateway.mjs            HTTP server, routes, static files, security
├── lib/
│   └── dom-adapter.mjs        defineSite() + runDomChat() browser driver
├── providers/                 one file per provider (14 shipped)
├── ui/                        Web UI: index.html, style/tabs/panels CSS, and six
│   │                          ES modules (core → status → providers; chat →
│   │                          askonce → app)
│   └── mock-chat.*            built-in Playground fake chat site
├── assets/                    icon.jpg (app icon), icon.svg (vector mark)
├── scripts/start-chrome.mjs   cross-platform debug browser launcher
├── docs/                      ADAPTERS.md, API.md
├── config.example.json        example configuration
├── README.md · CHANGELOG.md · LICENSE · THIRD_PARTY_NOTICES.md
└── package.json               no dependencies; Node >= 22.4
```

## Security and privacy

- **No credential storage.** Cookies and session tokens stay in the browser profile you control. ZeroToken Hub never writes them to disk, never logs them and never returns them through its API. Status detection only reports counts, a login-hint boolean and an expiry date.
- **Local by default.** The gateway binds `127.0.0.1`. Binding a non-local host is refused unless you set a gateway token.
- **Gateway token.** Set `ZEROTOKEN_TOKEN` (or `token` in `config.json`) and every `/api/*` and `/v1/*` call needs `Authorization: Bearer <token>`. Comparison is constant-time. The UI stores the token in `sessionStorage` only.
- **DNS-rebinding protection.** When bound to localhost, requests with a foreign `Host` header are rejected with 403.
- **No cross-origin access.** No CORS headers are sent, so other websites cannot call your local API from your browser.
- **Static allow-list.** The server only serves a fixed list of files; URL paths are never joined to the filesystem.
- **Hardened responses.** Strict Content-Security-Policy (`script-src 'self'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, no inline scripts or styles.
- **Input limits.** JSON bodies are limited to 1 MB, prompts to 120,000 characters, AskOnce to 8 models per request, and every browser operation has a timeout.
- **Untrusted output is escaped.** Model replies are rendered through a small Markdown renderer that escapes all HTML first and only emits a fixed set of tags. Links are limited to `http(s)`.
- **No telemetry.** ZeroToken Hub makes no network requests of its own except to the debug browser on your machine. Your browser loads the AI sites.
- **The Playground page** (`/mock/chat`) is a static test page. It has no API access and runs no gateway logic.

If you find a security problem, please open an issue with steps to reproduce and avoid posting private data.

## What does not work yet

This is an honest list for v1.0.0. Please read it before relying on the project.

- **The 12 real-site profiles are untested against the live websites.** They were written from the known page structure of each site and could not be checked against real accounts in the build environment. Expect to update selectors. The **Playground** provider is the only browser-backed provider that is verified end to end.
- **Pages with heavy login walls.** If a site shows a login page or a different layout, the gateway reports "could not find the message box" (or "could not send the message") and you must sign in or fix the selectors.
- **Slow compared with API calls.** A short answer through a browser takes roughly 5–10 seconds because the page types, streams at its own pace, and waits for the reply to settle.
- **Early stop on long pauses.** Settling is based on the reply text not changing for `settleMs` (1.5 s by default) and on the site's stop button. If a site has no detectable stop button and pauses longer than that, the answer can be cut short. Raise `timeouts.settleMs` or `settleMs` in that provider file.
- **Text only.** Images, file attachments, voice, tool calls (`tools` / function calling), code-interpreter output and citations are not sent or captured. System messages are passed as plain instructions in the prompt.
- **Fresh tab per request.** Site-side memory, custom instructions and model pickers are not managed. Earlier conversation turns are flattened into one transcript prompt. Very long chats are truncated to the last 120,000 characters.
- **Coarse streaming.** Deltas come from polling the page about three times per second, not token by token.
- **One model per site.** Each site provider offers its `default` model (whatever the site has selected). You cannot choose a specific model inside a site yet.
- **Cookie hints are only hints.** "Signed in" means a known sign-in cookie was seen; "Cookies found" means some cookies exist but no known sign-in cookie; a site can still expire or ask for a login.
- **No session refresh.** When a session expires, sign in again in the debug browser.
- **AskOnce has no merge step.** It shows every raw answer; it does not synthesize one combined answer.
- **Platform testing.** Only Linux with headless Chrome was exercised during development. The launcher has paths for macOS and Windows, but those platforms have not been tested.
- **No installer or launcher app.** Run it from source with Node.js. There is no Docker image, desktop wrapper or service installer yet.

## What needs work — and how you can help

**This project stays useful only if people like you keep the site profiles working and improve the rough edges. If you use it and something breaks, please open an issue. If you can fix it, please send a pull request. Even small fixes help — a corrected selector, a clearer error message, or a note that a site works on your machine. No contribution is too small, and you do not need permission to open an issue or a pull request.**

Concrete tasks that would help most:

1. **Verify and fix the site profiles** (`providers/*.mjs`) against the live sites. Add a short note in each file saying which date it was checked and what works (chat, streaming, stop button). Adding new providers is just as welcome (for example Meta AI, Poe, HuggingChat, chatglm.cn, qianwen.com, or regional variants).
2. **Write automated tests and CI.** The release was tested with local unit tests, HTTP security tests and a real-browser test against Playground. A public test suite and a GitHub Actions workflow that runs it would prevent regressions.
3. **Improve reply detection.** Better ways to know when a site has finished (for example watching network events through CDP instead of polling the DOM), and a more reliable submit step for rich editors.
4. **Add real streaming granularity** if a site exposes a stable JSON endpoint that can be called from inside the page.
5. **Support attachments and images** where the OpenAI API sends them, and tool calling for clients that need it.
6. **Session health:** detect expiry before an answer fails, show a re-login button on the failing chat message, and keep a conversation in the same tab when possible.
7. **Queueing and rate limiting** per provider so several concurrent requests do not fight over the same site.
8. **Test on macOS and Windows** with normal Chrome, Edge and Brave, and fix the launcher where needed.
9. **UI polish and translations:** more languages, a light theme, a demo GIF, and accessibility review with screen readers.
10. **Security review:** read `src/gateway.mjs`, `src/cdp.mjs` and `lib/dom-adapter.mjs` with an attacker's mindset and report anything you find.

When you open an issue, please include your operating system, Node.js version, browser version, the provider id, the exact error message, and (if possible) a screenshot of the site page with your private data hidden.

## Troubleshooting

| Symptom | What to do |
| ------- | ---------- |
| Header pill says **Browser: not running** | Run `node scripts/start-chrome.mjs` (or `npm run chrome`). Keep that browser window open. Then click the pill or **Recheck**. |
| `Port 3001 is already in use` | Stop the other process or start with `PORT=3002 node server.mjs`. |
| Chat error: **No debug browser is reachable** | Start the browser with `npm run chrome`, then try again. Check that the port matches (`--port` and `ZEROTOKEN_CDP_URL`). |
| Chat error: **could not find the message box** | You are probably signed out, or the site changed its layout. Sign in via **Providers → Open site**. If you are signed in, update the selectors in `providers/<id>.mjs`. |
| Chat error: **has no session cookies** | The gateway sees no cookies for that site in the debug browser profile. Open the site there and sign in. |
| Chat error: **could not send the message** | The submit step failed. Set `submitMode: "enter"` or `"click"` in the provider file, or update the submit selectors. |
| The browser exits at once on start | Another Chrome window may be using the same profile folder. Close it, or pass `--chrome "/path/to/chrome"` and use the dedicated profile. On minimal Linux systems, Chrome also needs its normal system libraries (fontconfig, NSS, GTK libraries). |
| Answer is cut short | Raise `timeouts.settleMs` in `config.json`, or add the site's stop-button selector to the provider's `selectors.streaming`. |
| `npm run chrome` cannot find a browser | Pass the path explicitly: `node scripts/start-chrome.mjs --chrome "/path/to/chrome"`. |
| Forgot the gateway token | Check `token` in `config.json` or the `ZEROTOKEN_TOKEN` value you started the gateway with. |

Useful commands while debugging a provider: `node server.mjs --version`, `node scripts/start-chrome.mjs --print` (shows the browser command without starting it), and open `http://127.0.0.1:9222/json/version` in the browser (checks that the debug browser is up).

## Credits and license

ZeroToken Hub is released under the [MIT License](LICENSE).

- Concept inspiration: [OpenClaw Zero Token](https://github.com/linuxhsj/openclaw-zero-token) by linuxhsj and contributors (MIT), which is a fork of [OpenClaw](https://github.com/openclaw/openclaw) by Peter Steinberger and contributors (MIT).
- No third-party source code is included. Full attribution and the upstream MIT notice are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Support

If ZeroToken Hub saves you time or money, you can support development here:

☕ [buymeacoffee.com/einnovoeg](https://buymeacoffee.com/einnovoeg)

## Disclaimer

ZeroToken Hub is for personal learning and experimentation with accounts **that you own**. It drives websites the way a person using a browser would. You are responsible for following each website's terms of service and for any consequences of using this software. Many sites limit automated use in their terms; check them before you use a provider. The authors are not liable for any misuse, account restrictions or other issues caused by this project. All product names and brands belong to their respective owners.
