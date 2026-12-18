/**
 * Shared helpers used across the gateway: typed errors, timing, random ids and
 * rough token estimates. Keeping these in one small module avoids duplicated
 * utility code in the HTTP, engine and adapter layers.
 */

/**
 * An error that already carries the HTTP status and a stable machine-readable
 * code. The HTTP layer sends `{ error: { message, type, code } }` for these.
 */
export class GatewayError extends Error {
  /**
   * @param {number} status  HTTP status code to send to the client.
   * @param {string} message Human-readable message that is safe to show.
   * @param {string} [code]  Stable short code (for example "site_login_required").
   */
  constructor(status, message, code = "gateway_error") {
    super(message);
    this.name = "GatewayError";
    this.status = status;
    this.code = code;
  }
}

/** Sleep for `ms` milliseconds. */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sleep that rejects with an AbortError as soon as `signal` is aborted. Used by
 * polling loops so a cancelled request does not wait for the next full poll.
 */
export function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Build the error thrown when a client cancels a request. */
export function abortError() {
  const err = new GatewayError(499, "Request cancelled.", "cancelled");
  err.name = "AbortError";
  return err;
}

/** Throw an AbortError when `signal` is already aborted. */
export function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw abortError();
  }
}

/** Random lowercase alphanumeric id (used for OpenAI-style completion ids). */
export function randomId(length = 16) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

/**
 * Rough token estimate (about four characters per token). Web models do not
 * report usage, so this is only an approximation for OpenAI client compatibility.
 */
export function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text ?? "").length / 4));
}

/** Cut `text` to at most `max` characters and append an ellipsis when cut. */
export function truncate(text, max) {
  const value = String(text ?? "");
  if (value.length <= max) {
    return value;
  }
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

/** Convert a list-like value into a clean array of non-empty strings. */
export function toStringList(value) {
  if (value == null) {
    return [];
  }
  const list = Array.isArray(value) ? value : [value];
  return list.map((item) => String(item ?? "").trim()).filter(Boolean);
}
