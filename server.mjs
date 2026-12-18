#!/usr/bin/env node
/**
 * ZeroToken Hub — command-line entry point.
 *
 *   node server.mjs            start the gateway (default http://127.0.0.1:3001)
 *   node server.mjs --help     show usage
 *   node server.mjs --version  print the version
 *
 * Configuration is read from config.json and environment variables; see
 * src/config.mjs and config.example.json.
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APP_NAME, VERSION, ConfigError, loadConfig } from "./src/config.mjs";
import { createGateway } from "./src/gateway.mjs";

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

function printHelp() {
  console.log(`${APP_NAME} ${VERSION}

Turn the AI websites you are already signed in to into one local,
OpenAI-compatible API and multi-model chat UI. No API keys needed.

Usage:
  node server.mjs                 Start the gateway and Web UI
  node server.mjs --version       Print the version
  node server.mjs --help          Show this help

Environment variables (override config.json):
  PORT                 Port to listen on (default 3001)
  HOST                 Address to bind (default 127.0.0.1; needs a token if not local)
  ZEROTOKEN_TOKEN      Gateway token required in "Authorization: Bearer <token>"
  ZEROTOKEN_CDP_URL    Debug browser endpoint (default http://127.0.0.1:9222)
  ZEROTOKEN_CONFIG     Path to a config file (default ./config.json)

Typical first run:
  1. node scripts/start-chrome.mjs     start the debug browser (npm run chrome)
  2. node server.mjs                   start the gateway, then open the printed URL
  3. In the Web UI, sign in to a site and press "Recheck"`);
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    return;
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(`${APP_NAME} ${VERSION}`);
    return;
  }

  let config;
  try {
    config = loadConfig({ rootDir: ROOT_DIR });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`Configuration error: ${err.message}`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  let gateway;
  try {
    gateway = await createGateway({ config });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return;
  }

  const { url, adapters, adapterErrors, config: runtime, engine } = gateway;
  console.log("");
  console.log(`  ${APP_NAME} ${VERSION}`);
  console.log(`  Web UI & API : ${url}`);
  console.log(`  OpenAI base  : ${url}/v1`);
  console.log(`  Gateway token: ${runtime.token ? "required (from config or environment)" : "not set (this computer only)"}`);
  console.log(`  Debug browser: ${runtime.cdpUrl}`);
  console.log(`  Providers    : ${adapters.length} loaded${adapterErrors.length ? `, ${adapterErrors.length} failed` : ""}`);
  for (const warning of adapterErrors) {
    console.warn(`  ! provider failed to load: ${warning}`);
  }
  try {
    const statuses = await engine.getStatuses({ refresh: true });
    console.log(
      `  Browser now  : ${statuses.browser.connected ? `connected (${statuses.browser.browser})` : "not running — start it with: npm run chrome"}`,
    );
  } catch {
    console.log("  Browser now  : unknown");
  }
  console.log("");
  console.log("  Press Ctrl+C to stop.");
  console.log("");

  let stopping = false;
  const shutdown = async () => {
    if (stopping) {
      return;
    }
    stopping = true;
    console.log("\nStopping ZeroToken Hub…");
    try {
      await gateway.close();
    } catch {
      // ignore shutdown errors
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isDirectRun =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
