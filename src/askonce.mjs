/**
 * AskOnce: send one question to several models at the same time and return
 * their answers. Available as:
 *   POST /api/askonce   { prompt, models?: string[], stream?: boolean }
 *
 * With stream=true (used by the Web UI) the response is a Server-Sent Events
 * stream of small JSON events:
 *   { type: "start"|"delta"|"done"|"error", model, ... }
 *   { type: "all-done" }
 */
import { GatewayError } from "./util.mjs";

function sse(res, payload) {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

/** Pick one default model per available provider, up to maxAskOnceModels. */
async function defaultModels(engine, config) {
  const statuses = await engine.getStatuses();
  const usable = statuses.providers.filter(
    (provider) => provider.status === "logged-in" || provider.status === "ready",
  );
  // Prefer real sites, then the built-in playground, then the demo model.
  usable.sort((a, b) => {
    const rank = (provider) => (provider.id === "demo" ? 2 : provider.experimental ? 0 : 1);
    return rank(a) - rank(b);
  });
  const picks = [];
  for (const provider of usable) {
    if (provider.models[0]) {
      picks.push(provider.models[0].id);
    }
    if (picks.length >= config.maxAskOnceModels) {
      break;
    }
  }
  return picks;
}

/**
 * Handle POST /api/askonce.
 * @param {object} options
 * @param {import("./engine.mjs").Engine} options.engine
 * @param {object} options.config
 * @param {object} options.body
 * @param {import("node:http").ServerResponse} options.res
 * @param {AbortSignal} options.signal
 */
export async function handleAskOnce({ engine, config, body, res, signal }) {
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    throw new GatewayError(400, "'prompt' must be a non-empty string.", "invalid_request");
  }
  if (prompt.length > config.maxPromptChars) {
    throw new GatewayError(
      400,
      `'prompt' is too long (${prompt.length} characters; limit is ${config.maxPromptChars}).`,
      "invalid_request",
    );
  }

  let requested = body.models;
  if (requested == null || (Array.isArray(requested) && requested.length === 0)) {
    requested = await defaultModels(engine, config);
    if (!requested.length) {
      throw new GatewayError(
        400,
        "No models are available. Start the debug browser, sign in, or pass models explicitly (for example demo/demo-chat).",
        "no_models",
      );
    }
  }
  if (!Array.isArray(requested)) {
    throw new GatewayError(400, "'models' must be an array of model ids.", "invalid_request");
  }
  const specs = [...new Set(requested.map((item) => String(item ?? "").trim()).filter(Boolean))];
  if (!specs.length) {
    throw new GatewayError(400, "'models' must contain at least one model id.", "invalid_request");
  }
  if (specs.length > config.maxAskOnceModels) {
    throw new GatewayError(
      400,
      `AskOnce accepts at most ${config.maxAskOnceModels} models per request.`,
      "too_many_models",
    );
  }

  // Validate every model before starting, so a typo fails the whole call.
  const targets = [];
  for (const spec of specs) {
    const resolved = await engine.resolveModel(spec);
    targets.push({ spec, id: resolved.id });
  }

  const stream = body.stream !== false; // AskOnce streams by default.
  const messages = [{ role: "user", content: prompt }];

  if (!stream) {
    const results = await Promise.all(
      targets.map(async (target) => {
        const startedAt = Date.now();
        try {
          const result = await engine.chat({ modelSpec: target.spec, messages, signal });
          return { model: target.id, ok: true, text: result.text, ms: Date.now() - startedAt };
        } catch (err) {
          return {
            model: target.id,
            ok: false,
            error: err?.message ?? "Request failed",
            code: err?.code ?? "error",
            ms: Date.now() - startedAt,
          };
        }
      }),
    );
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ prompt, results }));
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();

  await Promise.all(
    targets.map(async (target) => {
      const startedAt = Date.now();
      sse(res, { type: "start", model: target.id, ok: true });
      try {
        let collected = "";
        const result = await engine.chat({
          modelSpec: target.spec,
          messages,
          signal,
          onDelta: (delta) => {
            collected += delta;
            sse(res, { type: "delta", model: target.id, text: delta });
          },
        });
        sse(res, {
          type: "done",
          model: target.id,
          ok: true,
          text: result.text || collected,
          ms: Date.now() - startedAt,
        });
      } catch (err) {
        sse(res, {
          type: "error",
          model: target.id,
          ok: false,
          error: err?.message ?? "Request failed",
          code: err?.code ?? "error",
          ms: Date.now() - startedAt,
        });
      }
    }),
  );

  sse(res, { type: "all-done" });
  if (!res.writableEnded) {
    res.end();
  }
}
