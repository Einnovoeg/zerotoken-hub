/**
 * OpenAI-compatible endpoints:
 *   GET  /v1/models
 *   POST /v1/chat/completions   (JSON or Server-Sent Events when stream=true)
 *
 * Only the parts that local AI clients actually use are implemented: `model`,
 * `messages`, `stream`. Web chat pages do not report token usage, so the
 * `usage` field is a rough estimate.
 */
import { GatewayError, estimateTokens, randomId } from "./util.mjs";
import { buildPrompt, modelEntries, normalizeMessages } from "./engine.mjs";

/** Send an OpenAI-style error object. */
export function sendOpenAiError(res, status, message, type = "gateway_error", code = "error") {
  if (res.headersSent) {
    return;
  }
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ error: { message, type, code } }));
}

/** Build the body for GET /v1/models. */
export function modelsPayload({ config, adapters }) {
  const created = 1700000000; // Stable timestamp so clients do not see pointless changes.
  const data = [];
  for (const entry of modelEntries(adapters)) {
    data.push({
      id: entry.id,
      object: "model",
      created,
      owned_by: entry.provider,
    });
  }
  // "auto" and the configured aliases are selectable model names too.
  const extra = ["auto", ...Object.keys(config.aliases).filter((alias) => alias !== "auto")];
  for (const name of extra) {
    data.push({ id: name, object: "model", created, owned_by: "zerotoken-hub" });
  }
  return { object: "list", data };
}

function sseData(payload) {
  return `data: ${typeof payload === "string" ? payload : JSON.stringify(payload)}\n\n`;
}

/**
 * Handle POST /v1/chat/completions.
 * @param {object} options
 * @param {import("./engine.mjs").Engine} options.engine
 * @param {object} options.config
 * @param {object} options.body  Parsed JSON request body.
 * @param {import("node:http").ServerResponse} options.res
 * @param {AbortSignal} options.signal  Aborted when the client disconnects.
 */
export async function handleChatCompletions({ engine, config, body, res, signal }) {
  const requestedModel = body.model == null || body.model === "" ? config.defaultModel : String(body.model).trim();
  const messages = normalizeMessages(body.messages);
  const stream = body.stream === true;
  // Build the prompt early so prompt errors (for example an empty message)
  // are reported before any streaming headers are sent.
  buildPrompt(messages, { maxChars: config.maxPromptChars });

  // Resolve the model before opening a stream so "unknown model" gets a 404.
  const resolved = await engine.resolveModel(requestedModel);
  const id = `chatcmpl-${randomId(20)}`;
  const created = Math.floor(Date.now() / 1000);

  if (!stream) {
    let collected = "";
    const result = await engine.chat({
      modelSpec: requestedModel,
      messages,
      signal,
      onDelta: (delta) => {
        collected += delta;
      },
    });
    const content = result.text || collected;
    const promptTokens = estimateTokens(buildPrompt(messages, { maxChars: config.maxPromptChars }));
    const completionTokens = estimateTokens(content);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        id,
        object: "chat.completion",
        created,
        model: resolved.id,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
        },
      }),
    );
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();

  const writable = () => !res.writableEnded && !res.destroyed;
  const writeChunk = (delta, finishReason = null) => {
    if (!writable()) {
      return;
    }
    res.write(
      sseData({
        id,
        object: "chat.completion.chunk",
        created,
        model: resolved.id,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      }),
    );
  };

  writeChunk({ role: "assistant", content: "" });

  let streamed = "";
  try {
    const result = await engine.chat({
      modelSpec: requestedModel,
      messages,
      signal,
      onDelta: (delta) => {
        streamed += delta;
        writeChunk({ content: delta });
      },
    });
    // A local adapter might return text without calling onDelta.
    if (!streamed && result.text) {
      writeChunk({ content: result.text });
    }
    writeChunk({}, "stop");
    if (writable()) {
      res.write(sseData("[DONE]"));
      res.end();
    }
  } catch (err) {
    // Headers are already sent, so report the failure as a final SSE event.
    if (writable()) {
      res.write(
        sseData({
          error: {
            message: err?.message ?? "Provider error",
            type: "gateway_error",
            code: err?.code ?? "provider_error",
          },
        }),
      );
      res.write(sseData("[DONE]"));
      res.end();
    }
  }
}
