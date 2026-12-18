# HTTP API Reference

The gateway serves the Web UI and its API on the same origin (default `http://127.0.0.1:3001`).

- **Auth:** when a gateway token is configured (`ZEROTOKEN_TOKEN` env variable or `token` in `config.json`), every `/api/*` endpoint except `/api/config` and every `/v1/*` endpoint requires:

  ```http
  Authorization: Bearer <token>
  ```

  Without a token configured, those endpoints accept loopback clients only. `/health`, `/api/config` and the static Web UI never require the token; when a token is configured, `/api/config` and the Web UI are available to any client that can reach the gateway.
- **Content type:** send `Content-Type: application/json` for requests with a body. Bodies must be JSON objects and are limited to 1 MB.
- **CORS:** no CORS headers are sent. Browser pages from other origins cannot call the API. Non-browser clients (`curl`, Python, desktop apps, local servers) are unaffected.
- **Errors:** errors use an OpenAI-style envelope:

  ```json
  { "error": { "message": "Human readable text", "type": "gateway_error", "code": "model_not_found" } }
  ```

  `type` is `authentication_error` for 401, `not_found` for 404, and `gateway_error` otherwise.

  | HTTP | Typical `code` values |
  | ---- | --------------------- |
  | 400 | `invalid_request`, `too_many_models`, `no_models` |
  | 401 | `invalid_token` |
  | 403 | `bad_host`, `forbidden` |
  | 404 | `not_found`, `model_not_found` |
  | 405 | `method_not_allowed` |
  | 413 | `payload_too_large` |
  | 502 | `site_login_required`, `composer_not_found`, `submit_failed`, `site_unreachable`, `empty_reply`, `provider_error`, `browser_error`, `cdp_error` |
  | 503 | `browser_unavailable`, `no_providers`, `starting` |
  | 504 | `provider_timeout` |

## GET /health

Public health check.

```json
{ "ok": true, "name": "ZeroToken Hub", "version": "1.0.0" }
```

## GET /api/config

Returns the non-secret configuration for the Web UI. The gateway token is never included.

```json
{
  "name": "ZeroToken Hub",
  "version": "1.0.0",
  "tokenRequired": false,
  "defaultModel": "auto",
  "aliases": {},
  "cdpUrl": "http://127.0.0.1:9222",
  "buyMeACoffeeUrl": "https://buymeacoffee.com/einnovoeg",
  "limits": { "maxAskOnceModels": 8, "maxPromptChars": 120000, "maxBodyBytes": 1048576 },
  "timeouts": { "chatMs": 180000, "pollMs": 350, "settleMs": 1500, "detectMs": 4000 }
}
```

## GET /api/status

Session hints and provider list. Add `?refresh=1` to bypass the 2-second cache.

```json
{
  "browser": { "connected": true, "browser": "Chrome/131.0.0.0", "error": null },
  "providers": [
    {
      "id": "chatgpt-web",
      "name": "ChatGPT (web)",
      "vendor": "OpenAI",
      "kind": "dom",
      "experimental": true,
      "needsLogin": true,
      "description": "…",
      "notes": "…",
      "siteUrl": "https://chatgpt.com/",
      "loginUrl": "https://chatgpt.com/",
      "status": "logged-in",
      "expiresAt": 1798761600000,
      "cookieCount": 7,
      "models": [
        { "id": "chatgpt-web/default", "modelId": "default", "name": "ChatGPT (site default model)", "contextWindow": 128000 }
      ]
    }
  ],
  "warnings": []
}
```

`status` is one of `ready`, `logged-in`, `maybe`, `logged-out`, `browser-offline`. `expiresAt` is a Unix timestamp in milliseconds or `null` (session cookies). Cookie values are never returned.

## POST /api/providers/:id/open

Opens the provider's `loginUrl` in a new tab of the debug browser.

```json
{ "ok": true, "url": "https://claude.ai/login" }
```

Errors: `404 not_found`, `400 no_login_required`, `503 browser_unavailable`.

## GET /v1/models

OpenAI-compatible model list. Includes every `<provider>/<model>` id plus `auto` and configured aliases.

```json
{
  "object": "list",
  "data": [
    { "id": "demo/demo-chat", "object": "model", "created": 1700000000, "owned_by": "demo" },
    { "id": "playground-web/playground-chat", "object": "model", "created": 1700000000, "owned_by": "playground-web" },
    { "id": "auto", "object": "model", "created": 1700000000, "owned_by": "zerotoken-hub" }
  ]
}
```

## POST /v1/chat/completions

OpenAI-compatible chat completions for one model. Supported request fields: `model`, `messages`, `stream`. Other OpenAI fields (`temperature`, `max_tokens`, `tools`, …) are accepted but ignored.

### Request

```json
{
  "model": "auto",
  "messages": [
    { "role": "system", "content": "Be brief." },
    { "role": "user", "content": "Hello!" }
  ],
  "stream": false
}
```

- `model` — a model id from `/v1/models`, a provider id (its first model), a configured alias, or `auto`. If omitted, `defaultModel` is used. `auto` prefers a provider with a sign-in hint, then the built-in Playground, then the built-in Demo model.
- `messages` — non-empty array of `{ role, content }`. Roles: `system`, `developer`, `user`, `assistant`, `tool`. `content` may be a string or an array of parts; only `type: "text"` parts are used. At least one `user` message is required and the last message must be from the user.
- `stream` — `true` for Server-Sent Events, `false` (default) for one JSON response.

**History:** each web request runs in a fresh browser tab. If `messages` has only one user message it is sent as-is (with any system text as instructions). With more turns, the gateway builds a transcript (`User: …`, `Assistant: …`) and asks the model to continue the conversation. Prompts longer than 120,000 characters are trimmed from the start.

### Response (non-streaming)

```json
{
  "id": "chatcmpl-…",
  "object": "chat.completion",
  "created": 1797608795,
  "model": "demo/demo-chat",
  "choices": [
    {
      "index": 0,
      "message": { "role": "assistant", "content": "Hello! I am the built-in Demo model…" },
      "finish_reason": "stop"
    }
  ],
  "usage": { "prompt_tokens": 2, "completion_tokens": 65, "total_tokens": 67 }
}
```

`model` is the resolved model id (aliases and `auto` are resolved). `usage` is a rough estimate (about four characters per token); web chat pages do not report real token counts.

### Response (streaming)

With `"stream": true` the response is `text/event-stream`:

```text
data: {"id":"chatcmpl-…","object":"chat.completion.chunk","created":1797608795,"model":"playground-web/playground-chat","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}

data: {"id":"chatcmpl-…","object":"chat.completion.chunk","created":1797608795,"model":"playground-web/playground-chat","choices":[{"index":0,"delta":{"content":"You asked"},"finish_reason":null}]}

data: {"id":"chatcmpl-…","object":"chat.completion.chunk","created":1797608795,"model":"playground-web/playground-chat","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: [DONE]
```

If the provider fails after the stream has started, the gateway sends one final event with an `error` object and then `[DONE]`:

```text
data: {"error":{"message":"ChatGPT (web): could not find the message box…","type":"gateway_error","code":"composer_not_found"}}

data: [DONE]
```

Deltas are produced by polling the page, so chunks arrive a few times per second rather than token by token.

## POST /api/askonce

Ask one prompt several models at once. AskOnce uses the same engine as chat completions and runs each model in its own tab, so browser-backed providers answer in parallel.

### Request

```json
{
  "prompt": "What is 2 + 2?",
  "models": ["demo/demo-chat", "playground-web/playground-chat"],
  "stream": true
}
```

- `prompt` — non-empty string (limit 120,000 characters).
- `models` — 1 to 8 distinct model ids (any id accepted by `/v1/chat/completions`, including aliases and `auto`). Duplicates are removed. If omitted, the gateway picks the first model of every provider that is `logged-in` or `ready` (up to 8).
- `stream` — defaults to `true`.

### Streaming events (`stream: true`)

`text/event-stream` with JSON in each `data:` line:

```json
{"type":"start","model":"demo/demo-chat","ok":true}
{"type":"delta","model":"demo/demo-chat","text":"You said: "}
{"type":"done","model":"demo/demo-chat","ok":true,"text":"You said: …","ms":1002}
{"type":"error","model":"chatgpt-web/default","ok":false,"error":"…","code":"site_login_required","ms":12}
{"type":"all-done"}
```

Events for different models can be interleaved. A model ends with exactly one `done` or `error` event, and the stream ends with `all-done`.

### JSON response (`stream: false`)

```json
{
  "prompt": "What is 2 + 2?",
  "results": [
    { "model": "demo/demo-chat", "ok": true, "text": "…", "ms": 1002 },
    { "model": "chatgpt-web/default", "ok": false, "error": "…", "code": "site_login_required", "ms": 12 }
  ]
}
```

## Client examples

### Streaming with curl

```bash
curl --no-buffer http://127.0.0.1:3001/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "auto",
    "messages": [{ "role": "user", "content": "Say hello" }],
    "stream": true
  }'
```

### AskOnce with curl

```bash
curl --no-buffer http://127.0.0.1:3001/api/askonce \
  -H "Content-Type: application/json" \
  -d '{
    "prompt": "What is 2 + 2?",
    "models": ["demo/demo-chat", "playground-web/playground-chat"],
    "stream": true
  }'
```

### Python (official `openai` package)

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:3001/v1", api_key="zerotoken")

stream = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Hello!"}],
    stream=True,
)
for chunk in stream:
    print(chunk.choices[0].delta.content or "", end="", flush=True)
```

If the gateway requires a token, pass it as `api_key` or add the `Authorization: Bearer <token>` header in your client's settings.
