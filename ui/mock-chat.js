/**
 * Playground AI — a fake chat page used to exercise the real browser path.
 *
 * It behaves like a typical chat site: a message list, a textarea that sends
 * on Enter, an assistant bubble that fills in word by word, and a visible
 * "Stop generating" button while the answer is streaming. The ZeroToken Hub
 * Playground provider drives this page through the DevTools protocol.
 */

const chat = document.getElementById("chat");
const form = document.getElementById("composer-form");
const composer = document.getElementById("composer");
const sendButton = document.getElementById("send-button");
const stopButton = document.getElementById("stop-button");

let busy = false;
let streamTimer = null;
let stopped = false;

// A harmless session cookie so the page behaves like a real site.
document.cookie = "pg_session=demo; path=/; SameSite=Lax";

/** Build a deterministic reply that shows off Markdown and newlines. */
function generateReply(prompt) {
  const clean = String(prompt || "").replace(/\s+/g, " ").trim();
  const clipped = clean.length > 260 ? `${clean.slice(0, 259)}…` : clean;
  const wantsCode = /\b(code|snippet|example|javascript|function|markdown)\b/i.test(clean);
  const lines = [
    `You asked: “${clipped}”`,
    "",
    "This answer comes from the **Playground AI** page built into ZeroToken Hub. It is a small fake chat site with no account and no network access.",
    "Its job is to prove that the browser path works: the gateway opened this tab, typed your prompt, watched the reply stream in, and sent it back through the API.",
  ];
  if (wantsCode) {
    lines.push(
      "",
      "Here is a tiny example:",
      "",
      "```js",
      "const answer = await fetch('/v1/chat/completions', {",
      "  method: 'POST',",
      "  headers: { 'Content-Type': 'application/json' },",
      "  body: JSON.stringify({ model: 'playground-web/playground-chat', messages: [{ role: 'user', content: 'Hi' }] }),",
      "});",
      "```",
    );
  }
  lines.push(
    "",
    "Now pick a real site model in ZeroToken Hub (sign in to it in the debug browser first), or ask several models at once with Ask Once.",
  );
  return lines.join("\n");
}

function nearBottom() {
  return chat.scrollHeight - chat.scrollTop - chat.clientHeight < 120;
}

function scrollDown() {
  chat.scrollTop = chat.scrollHeight;
}

function showStop(visible) {
  stopButton.hidden = !visible;
}

function finishStreaming() {
  clearInterval(streamTimer);
  streamTimer = null;
  busy = false;
  showStop(false);
  sendButton.disabled = false;
}

function startStreaming(mdEl, reply) {
  const words = reply.match(/\S+\s*/g) ?? [reply];
  let index = 0;
  busy = true;
  stopped = false;
  sendButton.disabled = true;
  showStop(true);
  // Small "thinking" pause first, then stream words like a real site.
  streamTimer = setInterval(() => {
    if (index >= words.length) {
      finishStreaming();
      return;
    }
    const stick = nearBottom();
    mdEl.textContent += words[index];
    index += 1;
    if (stick) {
      scrollDown();
    }
  }, 55);
  setTimeout(() => {
    if (busy) {
      scrollDown();
    }
  }, 10);
}

function submitPrompt() {
  const text = composer.value.trim();
  if (!text || busy) {
    return;
  }
  const welcome = document.getElementById("welcome");
  if (welcome) {
    welcome.remove();
  }

  const userRow = document.createElement("div");
  userRow.className = "mock-msg mock-user";
  userRow.dataset.role = "user";
  const userBubble = document.createElement("div");
  userBubble.className = "bubble";
  userBubble.textContent = text;
  userRow.appendChild(userBubble);
  chat.appendChild(userRow);

  composer.value = "";
  composer.style.height = "";

  const assistantRow = document.createElement("div");
  assistantRow.className = "mock-msg mock-assistant";
  assistantRow.dataset.role = "assistant";
  const assistantBubble = document.createElement("div");
  assistantBubble.className = "bubble";
  const typing = document.createElement("div");
  typing.className = "typing";
  typing.setAttribute("aria-hidden", "true");
  typing.innerHTML = "<span></span><span></span><span></span>";
  const md = document.createElement("div");
  md.className = "md";
  assistantBubble.append(typing, md);
  assistantRow.appendChild(assistantBubble);
  chat.appendChild(assistantRow);
  scrollDown();

  busy = true;
  sendButton.disabled = true;
  showStop(true);

  const reply = generateReply(text);
  setTimeout(() => {
    typing.remove();
    if (stopped) {
      return;
    }
    startStreaming(md, reply);
  }, 420);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  submitPrompt();
});

composer.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    submitPrompt();
  }
});

composer.addEventListener("input", () => {
  composer.style.height = "auto";
  composer.style.height = `${Math.min(composer.scrollHeight, 180)}px`;
});

stopButton.addEventListener("click", () => {
  if (!busy) {
    return;
  }
  stopped = true;
  const rows = chat.querySelectorAll('[data-role="assistant"] .md');
  const last = rows[rows.length - 1];
  if (last && streamTimer) {
    last.textContent += " …";
  }
  finishStreaming();
});

composer.focus();
