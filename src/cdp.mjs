/**
 * Minimal Chrome DevTools Protocol (CDP) client built on Node's native
 * WebSocket and fetch. There are no third-party dependencies.
 *
 * The gateway uses a small part of CDP:
 *   - `Storage.getCookies`      → check which sites the user is signed in to
 *   - `Target.createTarget`     → open a fresh tab for a chat request or login page
 *   - `Target.attachToTarget`   → get a flat session for that tab
 *   - `Runtime.evaluate`        → read the page / focus the message box
 *   - `Input.insertText` / key events → type and press Enter like a user
 *
 * Every operation opens a short-lived connection and closes it again, so a
 * restarted browser never leaves the gateway with stale sockets.
 */

const DEFAULT_COMMAND_TIMEOUT_MS = 15000;

/** Error thrown for DevTools connection or protocol failures. */
export class CdpError extends Error {
  constructor(message) {
    super(message);
    this.name = "CdpError";
  }
}

/**
 * Ask a Chrome debug endpoint for its WebSocket URL (`GET /json/version`).
 * @param {string} cdpUrl  For example "http://127.0.0.1:9222".
 * @param {{timeoutMs?: number}} [options]
 */
export async function discoverCdp(cdpUrl, { timeoutMs = 4000 } = {}) {
  const base = String(cdpUrl).replace(/\/+$/, "");
  let response;
  try {
    response = await fetch(`${base}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
    });
  } catch (err) {
    const reason = err?.cause?.code ?? err?.name ?? "connection failed";
    throw new CdpError(`No debug browser answered at ${base} (${reason}).`);
  }
  if (!response.ok) {
    throw new CdpError(`The debug endpoint ${base} answered HTTP ${response.status}.`);
  }
  let info;
  try {
    info = await response.json();
  } catch {
    throw new CdpError(`The debug endpoint ${base} did not return JSON.`);
  }
  const wsUrl = info?.webSocketDebuggerUrl;
  if (typeof wsUrl !== "string" || !/^wss?:\/\//.test(wsUrl)) {
    throw new CdpError(`The debug endpoint ${base} did not report a WebSocket URL.`);
  }
  return {
    cdpUrl: base,
    webSocketDebuggerUrl: wsUrl,
    browser: typeof info.Browser === "string" && info.Browser ? info.Browser : "Chrome",
  };
}

/** A thin request/response wrapper around the browser-level DevTools socket. */
export class CdpConnection {
  #ws;
  #nextId = 0;
  #pending = new Map();
  #closed = false;
  #closeListeners = new Set();

  /**
   * @param {WebSocket} ws  An open WebSocket to the browser endpoint.
   * @param {object} version  Result of discoverCdp() (kept for display).
   */
  constructor(ws, version) {
    this.#ws = ws;
    this.version = version;
    this.#ws.addEventListener("message", (event) => this.#onMessage(event));
    this.#ws.addEventListener("close", () => this.#onClose());
    // "error" is always followed by "close"; pending calls are rejected there.
    this.#ws.addEventListener("error", () => {});
  }

  /**
   * Connect to a Chrome debug endpoint.
   * @param {string} cdpUrl
   * @param {{timeoutMs?: number}} [options]
   */
  static async connect(cdpUrl, { timeoutMs = 5000 } = {}) {
    const info = await discoverCdp(cdpUrl, { timeoutMs });
    const ws = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore close errors on a socket that never opened
        }
        reject(new CdpError(`Timed out connecting to the debug browser at ${info.cdpUrl}.`));
      }, timeoutMs);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      ws.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new CdpError(`Could not open a WebSocket to the debug browser at ${info.cdpUrl}.`));
        },
        { once: true },
      );
    });
    return new CdpConnection(ws, info);
  }

  get closed() {
    return this.#closed;
  }

  #onMessage(event) {
    let message;
    try {
      message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
    } catch {
      return;
    }
    if (message.id === undefined) {
      return; // Events are not used right now.
    }
    const entry = this.#pending.get(message.id);
    if (!entry) {
      return;
    }
    this.#pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      const err = new CdpError(`${entry.method} failed: ${message.error.message || "unknown DevTools error"}`);
      err.cdpCode = message.error.code;
      entry.reject(err);
    } else {
      entry.resolve(message.result ?? {});
    }
  }

  #onClose() {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    for (const entry of this.#pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new CdpError("The debug browser connection closed."));
    }
    this.#pending.clear();
    for (const listener of this.#closeListeners) {
      try {
        listener();
      } catch {
        // listeners are best-effort
      }
    }
  }

  /** Register a callback for when the socket closes. Returns an unsubscribe function. */
  onClose(listener) {
    this.#closeListeners.add(listener);
    return () => this.#closeListeners.delete(listener);
  }

  /**
   * Send a CDP command and wait for its result.
   * @param {string} method
   * @param {object} [params]
   * @param {string} [sessionId]  Required for page-level commands.
   * @param {number} [timeoutMs]
   */
  send(method, params = {}, sessionId = undefined, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS) {
    if (this.#closed) {
      return Promise.reject(new CdpError("The debug browser connection is closed."));
    }
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new CdpError(`${method} timed out after ${timeoutMs} ms.`));
      }, Math.max(1, timeoutMs));
      this.#pending.set(id, { resolve, reject, timer, method });
      const payload = { id, method, params };
      if (sessionId) {
        payload.sessionId = sessionId;
      }
      try {
        this.#ws.send(JSON.stringify(payload));
      } catch (err) {
        this.#pending.delete(id);
        clearTimeout(timer);
        reject(new CdpError(`Could not send ${method}: ${err.message}`));
      }
    });
  }

  /** Close the connection. Safe to call more than once. */
  close() {
    if (this.#closed) {
      return;
    }
    try {
      this.#ws.close();
    } catch {
      // ignore
    }
    this.#onClose();
  }

  // ---------------------------------------------------------------------------
  // High-level helpers used by the engine and the DOM adapter driver.
  // ---------------------------------------------------------------------------

  /** Open a new tab and return its target id. */
  async createTarget(url) {
    const result = await this.send("Target.createTarget", { url });
    if (!result.targetId) {
      throw new CdpError("Target.createTarget returned no target id.");
    }
    return result.targetId;
  }

  /** Close a tab. Missing tabs are ignored. */
  async closeTarget(targetId) {
    try {
      await this.send("Target.closeTarget", { targetId }, undefined, 4000);
    } catch {
      // The tab may already be closed by the site or the user.
    }
  }

  /** Attach to a tab with flat session mode and return the session id. */
  async attach(targetId) {
    const result = await this.send("Target.attachToTarget", { targetId, flatten: true });
    if (!result.sessionId) {
      throw new CdpError("Target.attachToTarget returned no session id.");
    }
    return result.sessionId;
  }

  /** Detach from a tab session. Errors are ignored. */
  async detach(sessionId) {
    try {
      await this.send("Target.detachFromTarget", { sessionId }, undefined, 4000);
    } catch {
      // ignore
    }
  }

  /**
   * Evaluate an expression in the attached page and return its JSON value.
   * Expressions must be trusted strings built by this codebase; never fold
   * user input into an expression.
   */
  async evaluate(sessionId, expression, { timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS } = {}) {
    const result = await this.send(
      "Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise: false },
      sessionId,
      timeoutMs,
    );
    if (result.exceptionDetails) {
      const description =
        result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluation failed";
      throw new CdpError(description);
    }
    return result.result?.value;
  }

  /**
   * Return every cookie in the browser profile. Uses the browser-wide
   * `Storage.getCookies` command; falls back to a blank tab if the browser
   * does not support it at the browser level.
   */
  async getCookies() {
    try {
      const result = await this.send("Storage.getCookies", {}, undefined, 8000);
      if (Array.isArray(result.cookies)) {
        return result.cookies;
      }
    } catch {
      // Fall through to the tab-based method.
    }
    const targetId = await this.createTarget("about:blank");
    let sessionId = null;
    try {
      sessionId = await this.attach(targetId);
      const result = await this.send("Network.getAllCookies", {}, sessionId, 8000);
      return Array.isArray(result.cookies) ? result.cookies : [];
    } finally {
      if (sessionId) {
        await this.detach(sessionId);
      }
      await this.closeTarget(targetId);
    }
  }

  /** Insert text into the focused element, like a user typing or pasting. */
  async insertText(sessionId, text) {
    await this.send("Input.insertText", { text }, sessionId, 30000);
  }

  /** Press Enter in the attached page. */
  async pressEnter(sessionId) {
    const base = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...base }, sessionId);
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, sessionId);
  }
}
