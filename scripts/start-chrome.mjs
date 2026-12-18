#!/usr/bin/env node
/**
 * Start a Chrome / Chromium / Edge / Brave instance with a debugging port and
 * its own profile folder, so ZeroToken Hub can reuse the sessions you sign in
 * to there.
 *
 *   node scripts/start-chrome.mjs                 start on port 9222
 *   node scripts/start-chrome.mjs --port 9333     use another port
 *   node scripts/start-chrome.mjs --chrome <path> use a specific browser binary
 *   node scripts/start-chrome.mjs --print         print the command without starting
 *   node scripts/start-chrome.mjs --headless      start headless (testing only)
 *   node scripts/start-chrome.mjs --no-sandbox    add --no-sandbox (containers)
 *
 * Why a separate profile? Chrome refuses a debug port on your normal profile,
 * and one profile folder cannot be open in two browser windows at once. This
 * script keeps a dedicated profile under the user's app-data folder.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

function flag(name) {
  return process.argv.includes(`--${name}`);
}

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const port = Number(option("port", process.env.ZEROTOKEN_CDP_PORT || "9222"));
const cdpUrl = `http://127.0.0.1:${port}`;
const headless = flag("headless");
const printOnly = flag("print");

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`Invalid --port value: ${option("port", "")}`);
  process.exit(1);
}

/** Locate a Chromium-based browser on this computer. */
function findBrowser() {
  const explicit = option("chrome", "");
  if (explicit) {
    return fs.existsSync(explicit) ? explicit : "";
  }
  const candidates = [];
  if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    );
  } else if (process.platform === "win32") {
    const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
    const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
    const localAppData = process.env.LOCALAPPDATA || "";
    candidates.push(
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(programFiles, "Chromium", "Application", "chrome.exe"),
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
      "/usr/bin/microsoft-edge",
      "/usr/bin/brave-browser",
    );
  }
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // ignore unreadable paths
    }
  }
  // Last resort: look for common command names on PATH.
  const names =
    process.platform === "win32"
      ? []
      : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      try {
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      } catch {
        // ignore
      }
    }
  }
  return "";
}

/** Dedicated profile folder for the debug browser, per operating system. */
function profileDir() {
  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "ZeroTokenHub", "ChromeProfile");
  }
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "ZeroTokenHub", "ChromeProfile");
  }
  return path.join(home, ".config", "zerotoken-hub", "chrome-profile");
}

async function debugEndpointAlive() {
  try {
    const response = await fetch(`${cdpUrl}/json/version`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function main() {
  if (await debugEndpointAlive()) {
    console.log(`The debug browser is already running at ${cdpUrl}.`);
    console.log("Open the ZeroToken Hub Web UI, go to Providers, and sign in to the sites you use.");
    return;
  }

  const browser = findBrowser();
  if (!browser) {
    console.error("No Chrome, Chromium, Edge or Brave found on this computer.");
    console.error('Install one, or pass its path: node scripts/start-chrome.mjs --chrome "/path/to/chrome"');
    process.exitCode = 1;
    return;
  }

  const dir = profileDir();
  fs.mkdirSync(dir, { recursive: true });

  const chromeArgs = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${dir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-features=Translate,MediaRouter",
    "--password-store=basic",
  ];
  if (headless) {
    chromeArgs.push("--headless=new", "--disable-gpu");
  }
  if (flag("no-sandbox")) {
    chromeArgs.push("--no-sandbox");
  }
  chromeArgs.push(option("url", "about:blank"));

  console.log(`Browser : ${browser}`);
  console.log(`Profile : ${dir}`);
  console.log(`CDP URL : ${cdpUrl}`);

  if (printOnly) {
    console.log(`\nCommand:\n"${browser}" ${chromeArgs.map((arg) => JSON.stringify(arg)).join(" ")}`);
    return;
  }

  const child = spawn(browser, chromeArgs, {
    detached: process.platform !== "win32",
    stdio: "ignore",
    windowsHide: false,
  });
  child.on("error", (err) => {
    console.error(`Could not start the browser: ${err.message}`);
    process.exitCode = 1;
  });

  for (let attempt = 0; attempt < 48; attempt += 1) {
    await sleep(250);
    if (await debugEndpointAlive()) {
      console.log("");
      console.log(`The debug browser is ready at ${cdpUrl}.`);
      console.log("Sign in to the AI sites you use, then return to ZeroToken Hub → Providers → Recheck.");
      child.unref();
      return;
    }
    if (child.exitCode !== null) {
      console.error(`The browser exited early (code ${child.exitCode}). Try again with a different --chrome path.`);
      process.exitCode = 1;
      return;
    }
  }
  console.error(`The browser did not open a debug port at ${cdpUrl} within 12 seconds.`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
