/**
 * Demo provider — a tiny model that runs inside the gateway process.
 *
 * It needs no browser and no account, so first-time users can test the Web UI,
 * streaming, AskOnce and the OpenAI-compatible API immediately. It never calls
 * the internet; its answers are short canned texts that describe the app.
 */
import { abortableSleep, truncate } from "../src/util.mjs";

/** Compose the demo answer for a conversation. */
function makeAnswer(messages, prompt) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content?.trim() || prompt.trim();
  const lower = lastUser.toLowerCase();
  const userTurns = messages.filter((m) => m.role === "user").length;

  if (/^(hi|hello|hey|yo|hiya|good (morning|evening|afternoon))\b/.test(lower)) {
    return "Hello! I am the built-in Demo model of ZeroToken Hub. I run locally and never call the internet. Ask me anything to watch the gateway stream a reply. When you want a real answer, sign in to an AI site in the debug browser or pick the built-in Playground model.";
  }
  if (/(who|what) are you|what is (this|zerotoken|zero token)|how does (this|it) work/.test(lower)) {
    return "ZeroToken Hub turns the AI websites you are already signed in to into one local, OpenAI-compatible API.\n\n1. Start the debug browser with `npm run chrome`.\n2. Sign in to the AI sites you use. The gateway never reads or stores your cookies.\n3. Ask from the Web UI, from AskOnce, or from any OpenAI-compatible client.\n\nI am Demo Chat, a small built-in model that runs in the gateway process. I need no browser and no account, so you can test the UI and API right away. The Playground provider shows the real browser path against a fake chat page served by this app.";
  }
  if (/\b(code|javascript|example|markdown|snippet)\b/.test(lower)) {
    return [
      "Here is a small example that calls this gateway from Node.js:",
      "",
      "```js",
      'const res = await fetch("http://127.0.0.1:3001/v1/chat/completions", {',
      '  method: "POST",',
      '  headers: { "Content-Type": "application/json" },',
      "  body: JSON.stringify({",
      '    model: "auto",',
      '    messages: [{ role: "user", content: "Hello!" }],',
      "  }),",
      "});",
      "console.log(await res.json());",
      "```",
      "",
      "Change `model` to any id from `GET /v1/models`. The Demo model is answering here; a real site model will replace me as soon as one is signed in.",
    ].join("\n");
  }

  const contextNote =
    userTurns > 1
      ? ` I received a conversation with ${messages.length} messages, so I know earlier turns were included.`
      : "";
  return `You said: “${truncate(lastUser, 400)}”\n\nThis is the built-in Demo model. It does not call any AI service; it only shows that the gateway, streaming and Web UI work.${contextNote}\n\nPick a real site model (or the built-in **Playground** model) for a real answer.`;
}

export default {
  id: "demo",
  name: "Demo (built-in)",
  kind: "local",
  vendor: "ZeroToken Hub",
  description: "A tiny built-in demo model. It always works and needs no browser or account.",
  notes: "Answers are canned text. Use it to test the UI and API, not for real questions.",
  experimental: false,
  models: [{ id: "demo-chat", name: "Demo Chat", contextWindow: 8192 }],

  /**
   * Stream the canned answer word by word.
   * @param {{messages: {role: string, content: string}[], prompt: string, signal?: AbortSignal, onDelta: (delta: string) => void}} params
   */
  async chat({ messages, prompt, onDelta, signal }) {
    const answer = makeAnswer(messages, prompt);
    const words = answer.match(/\S+\s*/g) ?? [answer];
    let collected = "";
    for (const word of words) {
      collected += word;
      onDelta(word);
      await abortableSleep(14 + (word.length % 4) * 6, signal);
    }
    return collected;
  },
};
