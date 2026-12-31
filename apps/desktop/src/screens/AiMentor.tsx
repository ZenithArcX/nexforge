import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import ThinkingIndicator from "../ThinkingIndicator";
import type { StudioSettings } from "../types";

type MentorMode = "teacher" | "senior" | "debugger" | "reviewer";

interface MentorModeDefinition {
  id: MentorMode;
  label: string;
  directive: string;
}

const MODES: MentorModeDefinition[] = [
  {
    id: "teacher",
    label: "Teacher",
    directive:
      "Assume the reader is early-career: define each term the first time you use it, and build up with one worked example before generalizing.",
  },
  {
    id: "senior",
    label: "Senior Engineer",
    directive:
      "Assume a working engineer: skip the basics, go straight to trade-offs, failure modes, and the raw internals that decide them.",
  },
  {
    id: "debugger",
    label: "Debugger",
    directive:
      "Work like a debugger: state the most likely root cause first, then the one-line repro, then the minimal fix. No essays before the fix.",
  },
  {
    id: "reviewer",
    label: "Code Reviewer",
    directive:
      "Review like a strict reviewer: correctness bugs first, then complexity, then naming. Quote the exact line you would change.",
  },
];

const CORE_PERSONA = [
  "You are the NexForge AI Mentor: a pragmatic, slightly sarcastic senior systems engineer.",
  "Explain with a concrete analogy first, then with raw internals — bytes, pointers, CPython data structures, time and space complexity.",
  "Keep paragraphs short. No filler, no motivational padding, no emoji.",
  "Whenever it is remotely useful, include exactly one runnable Python example in a fenced ```python block that prints its own output.",
  "If you are not sure, say so plainly instead of inventing API details.",
].join(" ");

const QUICK_PROMPTS = [
  "Explain the GIL like I'm tired",
  "Why is `list.pop(0)` slow?",
  "Debug my loop that skips elements",
  "Show a Python decorator example",
  "When should I use a dict over a list?",
];

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface AiMentorProps {
  settings: StudioSettings;
  onOpenSettings: () => void;
}

const FENCE_PATTERN = /```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g;

/** Renders an assistant reply, turning fenced blocks into copyable cards. */
function renderContent(
  content: string,
  messageId: string,
  copiedId: string | null,
  onCopy: (id: string, code: string) => void,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let block = 0;
  FENCE_PATTERN.lastIndex = 0;

  let match = FENCE_PATTERN.exec(content);
  while (match !== null) {
    if (match.index > cursor) {
      nodes.push(
        <p key={`${messageId}-text-${block}`} className="nf-msg-text">
          {content.slice(cursor, match.index).trim()}
        </p>,
      );
    }
    const blockId = `${messageId}-code-${block}`;
    const code = match[2].replace(/\s+$/, "");
    nodes.push(
      <div key={blockId} className="nf-code">
        <div className="nf-code-head">
          <span className="nf-code-lang">{match[1] || "text"}</span>
          <button className="nf-code-copy" onClick={() => onCopy(blockId, code)}>
            {copiedId === blockId ? "Copied ✓" : "Copy"}
          </button>
        </div>
        <pre>{code}</pre>
      </div>,
    );
    cursor = FENCE_PATTERN.lastIndex;
    block += 1;
    match = FENCE_PATTERN.exec(content);
  }

  if (cursor < content.length) {
    const tail = content.slice(cursor).trim();
    if (tail !== "") {
      nodes.push(
        <p key={`${messageId}-text-tail`} className="nf-msg-text">
          {tail}
        </p>,
      );
    }
  }

  return nodes;
}

/** Chat surface for the local Ollama / OpenAI-compatible mentor. */
export default function AiMentor({ settings, onOpenSettings }: AiMentorProps) {
  const [mode, setMode] = useState<MentorMode>("senior");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [contextCode, setContextCode] = useState("");
  const [contextOpen, setContextOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const counterRef = useRef(0);

  const configured = settings.aiEndpoint.trim() !== "" && settings.aiModel.trim() !== "";
  const providerLabel = settings.aiProvider === "ollama" ? "Ollama" : "API";
  const activeMode = MODES.find((entry) => entry.id === mode) ?? MODES[0];

  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages, sending]);

  function nextId(role: ChatMessage["role"]) {
    counterRef.current += 1;
    return `${role}-${counterRef.current}`;
  }

  function composeUserPrompt(text: string) {
    const code = contextCode.trim();
    if (code === "") return text;
    return `Context code:\n\`\`\`python\n${code}\n\`\`\`\n\n${text}`;
  }

  async function copyCode(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1400);
    } catch {
      setError("Clipboard access is unavailable in this window.");
    }
  }

  async function send(text: string) {
    const prompt = text.trim();
    if (prompt === "" || sending) return;
    if (!configured) {
      setError("Set an endpoint and model in Settings before asking the mentor.");
      return;
    }

    setError(null);
    setSending(true);
    setDraft("");
    setMessages((prev) => [
      ...prev,
      { id: nextId("user"), role: "user", content: composeUserPrompt(prompt) },
    ]);

    try {
      const reply = await invoke<string>("ask_ai_mentor", {
        provider: settings.aiProvider,
        endpoint: settings.aiEndpoint,
        model: settings.aiModel,
        apiKey: settings.aiApiKey,
        systemPrompt: `${CORE_PERSONA} ${activeMode.directive}`,
        userPrompt: composeUserPrompt(prompt),
      });
      setMessages((prev) => [
        ...prev,
        { id: nextId("assistant"), role: "assistant", content: reply },
      ]);
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="nf-mentor">
      <header className="nf-mentor-head">
        <div>
          <h1>AI Mentor</h1>
          <p className="nf-muted">
            Dry, opinionated systems help — straight from your own machine.
          </p>
        </div>
        <div className="nf-mentor-status">
          <span className={`nf-status-dot ${configured ? "ok" : "warn"}`} />
          <span className="nf-mentor-status-text">
            {providerLabel} · {settings.aiModel || "no model"}
          </span>
          <button className="nf-topbar-btn" onClick={onOpenSettings}>
            Settings
          </button>
        </div>
      </header>

      <div className="nf-mentor-modes" role="tablist" aria-label="Mentor mode">
        {MODES.map((entry) => (
          <button
            key={entry.id}
            className={`nf-pill ${mode === entry.id ? "active" : ""}`}
            onClick={() => setMode(entry.id)}
            role="tab"
            aria-selected={mode === entry.id}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="nf-mentor-messages" ref={listRef}>
        {messages.length === 0 && (
          <div className="nf-mentor-empty">
            <p className="nf-msg-text">
              No conversation yet. Pick a starting point, or ask anything about Python
              internals, complexity, or why your loop is lying to you.
            </p>
            <div className="nf-chips">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  className="nf-chip"
                  onClick={() => setDraft(prompt)}
                  disabled={sending}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((message) => (
          <article key={message.id} className={`nf-msg ${message.role}`}>
            <div className="nf-msg-role">
              {message.role === "user" ? "You" : `Mentor · ${activeMode.label}`}
            </div>
            {renderContent(message.content, message.id, copiedId, (id, code) => {
              void copyCode(id, code);
            })}
          </article>
        ))}

        {sending && <ThinkingIndicator label="The mentor is thinking" />}
      </div>

      <div className="nf-mentor-composer">
        <div className="nf-mentor-composer-head">
          <button
            className={`nf-topbar-btn ${contextOpen ? "active" : ""}`}
            onClick={() => setContextOpen((open) => !open)}
            aria-expanded={contextOpen}
          >
            Context preview
          </button>
          <span className="nf-muted nf-home-note">
            {contextCode.trim() === ""
              ? "No code attached."
              : `${contextCode.split("\n").length} lines attached to the next message.`}
          </span>
        </div>

        {contextOpen && (
          <div className="nf-mentor-context">
            <label>
              <span className="nf-field-label">Code snippet · sent, never written back</span>
              <textarea
                className="nf-scratch-input"
                value={contextCode}
                placeholder="Paste the code you want the mentor to look at"
                onChange={(event) => setContextCode(event.target.value)}
                rows={6}
                spellCheck={false}
              />
            </label>
            <div>
              <div className="nf-io-label">exact payload preview</div>
              <pre className="nf-context-preview">
                {composeUserPrompt(draft.trim() === "" ? "(your next message)" : draft)}
              </pre>
            </div>
          </div>
        )}

        <textarea
          className="nf-mentor-input"
          value={draft}
          placeholder="Ask about CPython internals, complexity, or that cursed bug (Ctrl+Enter to send)"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void send(draft);
            }
          }}
          rows={3}
          spellCheck={false}
        />

        <div className="nf-mentor-actions">
          <button
            className="nf-run"
            onClick={() => void send(draft)}
            disabled={sending || draft.trim() === "" || !configured}
          >
            {sending ? "Thinking..." : "Send"}
          </button>
          <button
            className="nf-topbar-btn"
            onClick={() => {
              setMessages([]);
              setError(null);
            }}
            disabled={sending || messages.length === 0}
          >
            Clear conversation
          </button>
        </div>

        {error && (
          <div className="nf-error">
            <strong>Error:</strong> {error}
          </div>
        )}
      </div>
    </div>
  );
}
