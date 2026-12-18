# Third-Party Notices and Credits

ZeroToken Hub is released under the MIT License (see [LICENSE](LICENSE)).
This file lists the projects and ideas that it credits. Compliance with their
licenses is important to this project.

## OpenClaw

- Project: [openclaw/openclaw](https://github.com/openclaw/openclaw)
- License: MIT
- Copyright: Copyright (c) 2025 Peter Steinberger and the OpenClaw contributors

OpenClaw is the original multi-channel AI gateway that the concept below builds
on. ZeroToken Hub is **not** a fork of OpenClaw and does not include any
OpenClaw source code. It is a small, independent implementation of the
"reuse browser sessions instead of API keys" idea.

## OpenClaw Zero Token

- Project: [linuxhsj/openclaw-zero-token](https://github.com/linuxhsj/openclaw-zero-token)
- License: MIT (inherited from OpenClaw)
- Author: linuxhsj and contributors

OpenClaw Zero Token is the fork that introduced the Zero Token concept: sign in
to the official web chat pages once, then send prompts through a unified local
gateway instead of paying for API tokens. Its provider list, "AskOnce"
multi-model idea, and browser-session approach inspired the design of
ZeroToken Hub.

ZeroToken Hub is a clean-room expansion of that concept. No source code from
openclaw-zero-token is vendored or copied here. ZeroToken Hub changes the
approach in several ways:

- no fork of a large monorepo: one small Node.js process, no runtime dependencies
- credentials stay inside the user's browser profile and are never written to disk
- one-file provider adapters instead of edits spread across core files
- generic page automation (DOM) for any chat site instead of per-site API clients
- OpenAI-compatible `/v1/chat/completions` and `/v1/models` endpoints
- AskOnce is built into the UI and the HTTP API

### MIT license text (as required for the projects above)

```
MIT License

Copyright (c) 2025 Peter Steinberger

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Runtime and tools (not bundled)

- **Node.js** (>= 22.4) — runtime requirement. Node.js is distributed under the
  MIT License by the OpenJS Foundation. It is not bundled with this project.
- **Chrome, Chromium, Microsoft Edge or Brave** — optional browser used through
  the DevTools protocol for site providers. Each browser has its own license
  and terms; none of them are bundled with this project.
- **OpenAI Python package** — only mentioned in an example snippet in the UI.
  It is not a dependency of this project.

## No third-party npm packages

`package.json` declares **no dependencies**. Everything in `src/`, `lib/`,
`providers/`, `ui/` and `scripts/` is original code written for ZeroToken Hub
under the MIT License.

## Brand names

All product names, logos and brands mentioned in this repository (ChatGPT,
Claude, Gemini, Grok, DeepSeek, Kimi, Qwen, GLM / Z.ai, Doubao, Perplexity,
Mistral Le Chat, Microsoft Copilot, Chrome and others) are the property of
their respective owners. They are used only to describe which websites the
optional, experimental site profiles talk to. ZeroToken Hub is not affiliated
with, sponsored by, or endorsed by any of these companies.
