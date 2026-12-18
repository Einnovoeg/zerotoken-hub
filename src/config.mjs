/**
 * Configuration loading and validation.
 *
 * Settings come from two places:
 *   1. `config.json` in the project folder (optional; see config.example.json)
 *   2. environment variables (override the file): PORT, HOST, ZEROTOKEN_TOKEN,
 *      ZEROTOKEN_CDP_URL, ZEROTOKEN_CONFIG
 *
 * The gateway listens on 127.0.0.1 by default. It refuses to listen on a
 * non-local address without a gateway token, and it refuses to talk to a
 * DevTools endpoint that is not on this computer unless `allowRemoteCdp` is on.
 */
import fs from "node:fs";
import path from "node:path";

export const APP_NAME = "ZeroToken Hub";
export const VERSION = "1.0.0";
export const DEFAULT_PORT = 3001;
export const DEFAULT_CDP_URL = "http://127.0.0.1:9222";
export const BUY_ME_A_COFFEE_URL = "https://buymeacoffee.com/einnovoeg";

/** Error raised for invalid or unsafe configuration (shown without a stack trace). */
export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}

/** True for host names that only resolve to this computer. */
export function isLoopbackHost(host) {
  const value = String(host ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return value === "127.0.0.1" || value === "localhost" || value === "::1" || value === "0:0:0:0:0:0:0:1";
}

/** True for socket addresses that belong to this computer. */
export function isLoopbackAddress(address) {
  const value = String(address ?? "").toLowerCase();
  return value === "127.0.0.1" || value === "::1" || value === "::ffff:127.0.0.1" || value.startsWith("127.");
}

/** Parse and range-check a TCP port. Port 0 lets the OS pick a free port. */
function parsePort(value, source) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError(`${source} must be a whole number between 0 and 65535 (got "${value}").`);
  }
  return port;
}

/** Parse an http(s) URL and strip a trailing slash so path joins are predictable. */
function parseHttpUrl(value, source) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new ConfigError(`${source} must be a full http(s) URL (got "${value}").`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(`${source} must use http or https (got "${value}").`);
  }
  return url.href.replace(/\/+$/, "");
}

/** Clamp a numeric timeout into a safe range. */
function numberInRange(value, fallback, min, max, name) {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  if (num < min || num > max) {
    throw new ConfigError(`${name} must be between ${min} and ${max} (got ${value}).`);
  }
  return Math.round(num);
}

/** Keep only string → string pairs for model aliases. */
function normalizeAliases(value) {
  const aliases = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return aliases;
  }
  for (const [key, target] of Object.entries(value)) {
    const name = String(key).trim();
    const dest = String(target ?? "").trim();
    if (name && dest) {
      aliases[name] = dest;
    }
  }
  return aliases;
}

/**
 * Load, merge and validate configuration.
 * @param {object} options
 * @param {string} [options.rootDir]  Project folder that contains `providers/`, `ui/` and optional `config.json`.
 * @param {NodeJS.ProcessEnv} [options.env]  Environment source (injectable for tests).
 */
export function loadConfig({ rootDir, env = process.env } = {}) {
  const root = path.resolve(rootDir ?? process.cwd());
  const file = env.ZEROTOKEN_CONFIG ? path.resolve(env.ZEROTOKEN_CONFIG) : path.join(root, "config.json");

  let raw = {};
  if (fs.existsSync(file)) {
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      throw new ConfigError(`Could not read ${file}: ${err.message}`);
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new ConfigError(`${file} must contain a JSON object.`);
    }
  }

  const rawTimeouts = raw.timeouts && typeof raw.timeouts === "object" ? raw.timeouts : {};
  const timeouts = {
    chatMs: numberInRange(rawTimeouts.chatMs, 180000, 5000, 900000, "timeouts.chatMs"),
    pollMs: numberInRange(rawTimeouts.pollMs, 350, 100, 5000, "timeouts.pollMs"),
    settleMs: numberInRange(rawTimeouts.settleMs, 1500, 400, 15000, "timeouts.settleMs"),
    detectMs: numberInRange(rawTimeouts.detectMs, 4000, 500, 30000, "timeouts.detectMs"),
  };

  const config = {
    rootDir: root,
    host: String(env.HOST ?? raw.host ?? "127.0.0.1").trim(),
    port: parsePort(env.PORT ?? raw.port ?? DEFAULT_PORT, "port"),
    cdpUrl: parseHttpUrl(env.ZEROTOKEN_CDP_URL ?? raw.cdpUrl ?? DEFAULT_CDP_URL, "cdpUrl"),
    token: String(env.ZEROTOKEN_TOKEN ?? raw.token ?? "").trim(),
    allowRemoteCdp: Boolean(raw.allowRemoteCdp ?? false),
    defaultModel: String(raw.defaultModel ?? "auto").trim() || "auto",
    aliases: normalizeAliases(raw.aliases),
    timeouts,
    // Limits that are not meant to be tuned per user.
    maxBodyBytes: 1024 * 1024,
    maxPromptChars: 120000,
    maxAskOnceModels: 8,
  };

  if (!config.host) {
    throw new ConfigError("host must not be empty.");
  }
  if (!isLoopbackHost(config.host) && !config.token) {
    throw new ConfigError(
      'Refusing to listen on a non-local host without a gateway token. Set "token" in config.json (or ZEROTOKEN_TOKEN), or keep host at 127.0.0.1.',
    );
  }
  const cdp = new URL(config.cdpUrl);
  if (!isLoopbackHost(cdp.hostname) && !config.allowRemoteCdp) {
    throw new ConfigError(
      "cdpUrl must point to this computer. Set allowRemoteCdp to true only if you trust the network path to that browser.",
    );
  }

  return config;
}

/**
 * Safe subset of the configuration for the Web UI. The token itself is never
 * returned; the UI only learns whether a token is required.
 */
export function publicConfig(config) {
  return {
    name: APP_NAME,
    version: VERSION,
    tokenRequired: Boolean(config.token),
    defaultModel: config.defaultModel,
    aliases: config.aliases,
    cdpUrl: config.cdpUrl,
    buyMeACoffeeUrl: BUY_ME_A_COFFEE_URL,
    limits: {
      maxAskOnceModels: config.maxAskOnceModels,
      maxPromptChars: config.maxPromptChars,
      maxBodyBytes: config.maxBodyBytes,
    },
    timeouts: config.timeouts,
  };
}
