# Changelog

All notable changes to ZeroToken Hub are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] — 2026-12-18

The first public release. ZeroToken Hub turns the AI websites you are already
signed in to into one local, OpenAI-compatible API and multi-model chat UI.

### Added

- **Zero-dependency gateway** (`server.mjs`, `src/`) written for Node.js 22.4+
  with no npm dependencies and no build step.
- **Minimal DevTools protocol client** (`src/cdp.mjs`) built on Node's native
  WebSocket and fetch. It reads browser cookies for status hints, opens tabs for
  chat requests, types prompts with `Input.insertText`, presses Enter, and
  closes tabs when done.
- **Generic DOM adapter engine** (`lib/dom-adapter.mjs`, `runDomChat`) that
  drives any web chat page: navigate fresh tab → focus message box → insert
  prompt → submit (Enter, click, or automatic fallback) → poll the last
  assistant reply → emit streaming text deltas → settle and close the tab.
  Handles cancellation with AbortSignal and returns partial answers when a
  completion already started.
- **One-file provider SDK** (`providers/*.mjs`): each site profile declares its
  URL, cookie hints, input/submit/response/streaming selectors and models.
  Adapters are loaded automatically; a broken file never stops the others.
- **14 built-in providers:**
  - `demo` — local canned model for instant UI/API testing (no browser needed)
  - `playground-web` — built-in fake chat site at `/mock/chat` that exercises
    the real browser path (streams word by word, has a stop button)
  - 12 experimental site profiles: ChatGPT, Claude, Gemini, Grok, DeepSeek,
    Kimi, Qwen Chat, Z.ai / GLM, Doubao, Perplexity, Mistral Le Chat,
    Microsoft Copilot
- **Polished Web UI** (`ui/`) with four tabs:
  - **Chat** — model picker grouped by provider with unavailable models marked,
    streaming answers, safe Markdown rendering, copy buttons, stop button,
    conversation history, example prompts
  - **Ask Once** — pick up to 8 models, ask one question, watch every answer
    stream into its own comparison card with latency and per-card errors
  - **Providers** — session detection with cookie hints and expiry, one-click
    "Open site" in the debug browser, setup steps, warnings
  - **API** — base URL, token help, endpoint list and copyable curl/Python
    snippets generated for the current origin
  - Custom hover tooltips on every interactive control, keyboard focus styles,
    dark local-first theme, responsive layout down to mobile widths
- **OpenAI-compatible API**:
  - `GET /v1/models` — every `<provider>/<model>` id plus `auto` and aliases
  - `POST /v1/chat/completions` — JSON and Server-Sent Events streaming,
    OpenAI-style errors, rough usage estimates
  - Model aliases and an `auto` model that prefers a signed-in site, then the
    Playground, then the Demo model
  - Multi-turn history is flattened into a context transcript for web pages
- **AskOnce HTTP API** (`POST /api/askonce`) with concurrent fan-out, SSE event
  stream (`start` / `delta` / `done` / `error` / `all-done`) and JSON mode.
- **Status and login API** (`GET /api/status`, `GET /api/config`,
  `POST /api/providers/:id/open`).
- **Debug browser launcher** (`scripts/start-chrome.mjs`, `npm run chrome`)
  that finds Chrome/Chromium/Edge/Brave on macOS, Linux and Windows, uses a
  dedicated profile folder, and waits until the debug port answers.
- **Security defaults**:
  - loopback bind (`127.0.0.1`) by default; non-local hosts require a token
  - optional gateway token (`ZEROTOKEN_TOKEN` or `config.json`) with
    constant-time comparison; UI token stored only in `sessionStorage`
  - Host header check against the bind address (DNS rebinding protection)
  - no CORS headers, so other websites cannot call the local API
  - fixed static-file allow-list (no filesystem paths from URLs)
  - strict Content-Security-Policy and other security headers
  - 1 MB body limit, JSON-object validation, request timeouts
  - credentials never written to disk; the gateway only uses the browser's
    existing session through DevTools
- **Configuration** via `config.json` (example included) and environment
  variables: `PORT`, `HOST`, `ZEROTOKEN_TOKEN`, `ZEROTOKEN_CDP_URL`,
  `ZEROTOKEN_CONFIG`.
- **Documentation**: `README.md`, `docs/ADAPTERS.md`, `docs/API.md`,
  `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`.
- **Application icon**: 512×512 app icon in `assets/icon.jpg` and a scalable vector version (the full rounded-square mark) in `assets/icon.svg` used by the UI favicon and header.

### Verified in this release

- 15 unit and HTTP security tests pass (`config`, message flattening, DOM delta
  logic, registry, endpoints, errors, aliases, auth, traversal, size limit,
  Host header, CORS).
- Real-browser end-to-end test passes against the built-in Playground provider
  with headless Chrome 159: status detection, non-stream answer, streaming,
  multi-turn transcript, AskOnce fan-out, login-required error, open-site tab.
- Web UI was driven in a real browser: chat streaming, AskOnce cards, provider
  cards, tooltips on hover, token dialog, mobile layout, zero console errors.

### Known limitations

See the "What does not work yet" and "What needs work" sections in
[README.md](README.md). The 12 real-site profiles have **not** been verified
against the live websites in this environment; they are starting points that
will need selector updates from the community.
