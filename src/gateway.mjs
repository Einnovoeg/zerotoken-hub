/**
 * HTTP gateway: static Web UI, status/login API, AskOnce and the
 * OpenAI-compatible endpoints.
 *
 * Security model (local-first):
 *   - listens on 127.0.0.1 by default; a non-local host requires a gateway token
 *   - when a token is set, /api/* and /v1/* require "Authorization: Bearer <token>"
 *   - without a token, those endpoints only accept loopback clients
 *   - Host header is checked against the bind address to block DNS rebinding
 *   - no CORS headers are sent, so other websites cannot call the local API
 *   - static files come from a fixed allow-list (no filesystem paths from URLs)
 *   - request bodies are size-limited and must be JSON objects
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { APP_NAME, VERSION, isLoopbackAddress, isLoopbackHost, publicConfig } from "./config.mjs";
import { loadAdapters } from "./registry.mjs";
import { Engine } from "./engine.mjs";
import { GatewayError } from "./util.mjs";
import { handleChatCompletions, modelsPayload, sendOpenAiError } from "./openai.mjs";
import { handleAskOnce } from "./askonce.mjs";

/** Static files the gateway is allowed to serve. The URL is the key; no user path is joined blindly. */
const STATIC_ROUTES = {
  "/": { file: "ui/index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "ui/index.html", type: "text/html; charset=utf-8" },
  "/core.js": { file: "ui/core.js", type: "text/javascript; charset=utf-8" },
  "/status.js": { file: "ui/status.js", type: "text/javascript; charset=utf-8" },
  "/providers.js": { file: "ui/providers.js", type: "text/javascript; charset=utf-8" },
  "/chat.js": { file: "ui/chat.js", type: "text/javascript; charset=utf-8" },
  "/askonce.js": { file: "ui/askonce.js", type: "text/javascript; charset=utf-8" },
  "/app.js": { file: "ui/app.js", type: "text/javascript; charset=utf-8" },
  "/style.css": { file: "ui/style.css", type: "text/css; charset=utf-8" },
  "/tabs.css": { file: "ui/tabs.css", type: "text/css; charset=utf-8" },
  "/panels.css": { file: "ui/panels.css", type: "text/css; charset=utf-8" },
  "/mock/chat": { file: "ui/mock-chat.html", type: "text/html; charset=utf-8" },
  "/mock-chat.js": { file: "ui/mock-chat.js", type: "text/javascript; charset=utf-8" },
  "/mock-chat.css": { file: "ui/mock-chat.css", type: "text/css; charset=utf-8" },
  "/icon.svg": { file: "assets/icon.svg", type: "image/svg+xml" },
  "/icon.png": { file: "assets/icon.png", type: "image/png" },
  "/icon.jpg": { file: "assets/icon.jpg", type: "image/jpeg" },
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

/** Constant-time comparison of an Authorization header with the configured token. */
function tokenMatches(header, token) {
  const match = /^Bearer\s+(.+)$/i.exec(String(header ?? "").trim());
  if (!match) {
    return false;
  }
  const provided = Buffer.from(match[1].trim(), "utf8");
  const expected = Buffer.from(token, "utf8");
  if (provided.length !== expected.length) {
    crypto.timingSafeEqual(expected, expected); // keep timing independent of prefix length
    return false;
  }
  return crypto.timingSafeEqual(provided, expected);
}

/** Extract the hostname from a Host header ("localhost:3001", "[::1]:3001"). */
function hostHeaderName(header) {
  const value = String(header ?? "").trim();
  if (!value) {
    return "";
  }
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end > 0 ? value.slice(1, end) : "";
  }
  return value.split(":")[0];
}

/** Read and parse a JSON object body with a hard size limit. */
async function readJsonBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      throw new GatewayError(413, "Request body is too large.", "payload_too_large");
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) {
    throw new GatewayError(400, "Request body must be a JSON object.", "invalid_request");
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new GatewayError(400, "Request body must be valid JSON.", "invalid_request");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new GatewayError(400, "Request body must be a JSON object.", "invalid_request");
  }
  return parsed;
}

/** Abort controller that fires when the client goes away before the response ends. */
function bindClientAbort(res) {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller;
}

/** Send an error response without leaking internals or stack traces. */
function fail(res, err) {
  if (res.headersSent) {
    try {
      res.end();
    } catch {
      // ignore
    }
    return;
  }
  const isGateway = err instanceof GatewayError;
  const status = isGateway ? err.status : 500;
  if (!isGateway) {
    console.error("[zerotoken-hub] unexpected error:", err);
  }
  if (status === 413) {
    res.setHeader("Connection", "close");
  }
  const message = isGateway ? err.message : "Internal gateway error.";
  const type = status === 401 ? "authentication_error" : status === 404 ? "not_found" : "gateway_error";
  sendOpenAiError(res, status, message, type, isGateway ? err.code : "internal_error");
}

/** Build the request handler once adapters and engine exist. */
function createHandler({ config, adapters, engine }) {
  const rootDir = config.rootDir;
  const loopbackBind = isLoopbackHost(config.host);

  const hostAllowed = (req) => {
    if (!loopbackBind) {
      return true; // A token is mandatory for non-local binds (enforced in loadConfig).
    }
    return isLoopbackHost(hostHeaderName(req.headers.host));
  };
  // Static files and /api/config only need "local or token"; the rest needs auth.
  const localOrToken = (req) => Boolean(config.token) || isLoopbackAddress(req.socket.remoteAddress);
  const authorized = (req) => {
    if (!config.token) {
      return isLoopbackAddress(req.socket.remoteAddress);
    }
    return tokenMatches(req.headers.authorization, config.token);
  };

  const sendJson = (res, status, payload) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(payload));
  };

  const serveStatic = async (req, res, route) => {
    let body;
    try {
      body = await fs.readFile(path.join(rootDir, route.file));
    } catch {
      throw new GatewayError(404, "Not found.", "not_found");
    }
    res.writeHead(200, {
      "Content-Type": route.type,
      "Cache-Control": "no-store",
      "Content-Length": body.length,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  };

  return async function handle(req, res) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      res.setHeader(name, value);
    }
    if (!hostAllowed(req)) {
      throw new GatewayError(403, "This gateway only accepts requests addressed to localhost.", "bad_host");
    }

    const method = (req.method ?? "GET").toUpperCase();
    let pathname;
    let url;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
      pathname = decodeURIComponent(url.pathname);
    } catch {
      throw new GatewayError(400, "Malformed request URL.", "invalid_request");
    }
    if (pathname.includes("\0")) {
      throw new GatewayError(400, "Malformed request URL.", "invalid_request");
    }

    // Cross-origin browser calls are blocked because no CORS headers are sent.
    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // ---- Static Web UI and the built-in playground page -------------------
    if ((method === "GET" || method === "HEAD") && Object.prototype.hasOwnProperty.call(STATIC_ROUTES, pathname)) {
      await serveStatic(req, res, STATIC_ROUTES[pathname]);
      return;
    }

    // ---- Public health and UI configuration --------------------------------
    if (method === "GET" && pathname === "/health") {
      sendJson(res, 200, { ok: true, name: APP_NAME, version: VERSION });
      return;
    }
    if (method === "GET" && pathname === "/api/config") {
      if (!localOrToken(req)) {
        throw new GatewayError(403, "Forbidden.", "forbidden");
      }
      sendJson(res, 200, publicConfig(config));
      return;
    }

    // ---- Everything below needs gateway authentication ---------------------
    const isApi = pathname.startsWith("/api/") || pathname === "/api";
    const isV1 = pathname.startsWith("/v1/") || pathname === "/v1";
    if (isApi || isV1) {
      if (!authorized(req)) {
        throw new GatewayError(401, "Invalid or missing gateway token.", "invalid_token");
      }
    }

    if (pathname === "/v1/models") {
      if (method !== "GET") {
        throw new GatewayError(405, "Use GET for /v1/models.", "method_not_allowed");
      }
      sendJson(res, 200, modelsPayload({ config, adapters }));
      return;
    }

    if (pathname === "/v1/chat/completions") {
      if (method !== "POST") {
        throw new GatewayError(405, "Use POST for /v1/chat/completions.", "method_not_allowed");
      }
      const body = await readJsonBody(req, config.maxBodyBytes);
      const abort = bindClientAbort(res);
      await handleChatCompletions({ engine, config, body, res, signal: abort.signal });
      return;
    }

    if (pathname === "/api/status") {
      if (method !== "GET") {
        throw new GatewayError(405, "Use GET for /api/status.", "method_not_allowed");
      }
      const statuses = await engine.getStatuses({ refresh: url.searchParams.get("refresh") === "1" });
      sendJson(res, 200, { ...statuses, warnings: [...statuses.warnings, ...engine.adapterErrors] });
      return;
    }

    if (pathname === "/api/askonce") {
      if (method !== "POST") {
        throw new GatewayError(405, "Use POST for /api/askonce.", "method_not_allowed");
      }
      const body = await readJsonBody(req, config.maxBodyBytes);
      const abort = bindClientAbort(res);
      await handleAskOnce({ engine, config, body, res, signal: abort.signal });
      return;
    }

    const openMatch = /^\/api\/providers\/([a-z0-9-]+)\/open$/.exec(pathname);
    if (openMatch) {
      if (method !== "POST") {
        throw new GatewayError(405, "Use POST to open a login page.", "method_not_allowed");
      }
      const result = await engine.openLogin(openMatch[1]);
      sendJson(res, 200, result);
      return;
    }

    throw new GatewayError(404, "Not found.", "not_found");
  };
}

/**
 * Create the HTTP gateway: bind the port, load providers, build the engine and
 * start handling requests. Returns handles used by the CLI and by tests.
 */
export async function createGateway({ config }) {
  const server = http.createServer((req, res) => {
    if (!handler) {
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: { message: "The gateway is still starting.", type: "gateway_error", code: "starting" } }));
      return;
    }
    handler(req, res).catch((err) => fail(res, err));
  });
  server.headersTimeout = 30000;
  server.requestTimeout = 0; // Streaming answers can run for minutes; providers have their own timeout.
  server.keepAliveTimeout = 65000;

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err.code === "EADDRINUSE") {
        reject(new Error(`Port ${config.port} is already in use. Stop the other process or set PORT to a free port.`));
      } else {
        reject(new Error(`Could not listen on ${config.host}:${config.port}: ${err.message}`));
      }
    };
    server.once("error", onError);
    server.listen(config.port, config.host, () => {
      server.off("error", onError);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : config.port;
  const runtimeConfig = { ...config, port };

  const { adapters, errors: adapterErrors } = await loadAdapters({ config: runtimeConfig });
  const engine = new Engine({ config: runtimeConfig, adapters });
  engine.adapterErrors = adapterErrors;

  let handler = createHandler({ config: runtimeConfig, adapters, engine });

  const shownHost = runtimeConfig.host === "127.0.0.1" ? "127.0.0.1" : runtimeConfig.host === "::1" ? "[::1]" : runtimeConfig.host === "localhost" ? "localhost" : runtimeConfig.host;
  const url = `http://${shownHost}:${port}`;

  return {
    server,
    config: runtimeConfig,
    adapters,
    adapterErrors,
    engine,
    url,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
