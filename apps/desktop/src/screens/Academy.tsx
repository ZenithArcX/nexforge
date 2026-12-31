import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { ACADEMY_CHAPTERS } from "../academyData";
import type { AcademyChapter, DeepChapter, SimpleChapter } from "../academyData";
import ThinkingIndicator from "../ThinkingIndicator";
import type { StudioSettings, TestCaseResultDto } from "../types";

type TokenKind = "plain" | "comment" | "string" | "keyword" | "builtin" | "number";

interface Token {
  kind: TokenKind;
  text: string;
}

const PY_KEYWORDS = new Set([
  "def",
  "class",
  "return",
  "if",
  "elif",
  "else",
  "for",
  "while",
  "in",
  "and",
  "or",
  "not",
  "True",
  "False",
  "None",
  "import",
  "from",
  "as",
  "with",
  "try",
  "except",
  "finally",
  "pass",
  "break",
  "continue",
  "lambda",
  "raise",
  "yield",
  "global",
  "nonlocal",
  "assert",
  "del",
  "is",
]);

const PY_BUILTINS = new Set([
  "print",
  "input",
  "len",
  "range",
  "int",
  "str",
  "float",
  "list",
  "dict",
  "set",
  "tuple",
  "map",
  "sum",
  "min",
  "max",
  "sorted",
  "enumerate",
  "zip",
  "id",
  "type",
  "isinstance",
  "getrefcount",
  "bytearray",
]);

const NUMBER_PATTERN =
  /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/;

/** Minimal Python tokenizer so chapter snippets reuse the `.tok-*` palette. */
function tokenizePython(source: string): Token[] {
  const tokens: Token[] = [];
  let plain = "";
  let i = 0;

  const flushPlain = () => {
    if (plain.length > 0) {
      tokens.push({ kind: "plain", text: plain });
      plain = "";
    }
  };

  while (i < source.length) {
    const ch = source.charAt(i);

    if (ch === "#") {
      flushPlain();
      let end = i;
      while (end < source.length && source.charAt(end) !== "\n") end += 1;
      tokens.push({ kind: "comment", text: source.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === '"' || ch === "'") {
      flushPlain();
      const triple = source.startsWith(ch.repeat(3), i);
      const delimiter = triple ? ch.repeat(3) : ch;
      let end = i + delimiter.length;
      while (end < source.length) {
        if (source.charAt(end) === "\\") {
          end += 2;
          continue;
        }
        if (source.startsWith(delimiter, end)) {
          end += delimiter.length;
          break;
        }
        if (!triple && source.charAt(end) === "\n") break;
        end += 1;
      }
      tokens.push({ kind: "string", text: source.slice(i, end) });
      i = end;
      continue;
    }

    if (ch >= "0" && ch <= "9") {
      const match = NUMBER_PATTERN.exec(source.slice(i));
      if (match) {
        flushPlain();
        tokens.push({ kind: "number", text: match[0] });
        i += match[0].length;
        continue;
      }
    }

    if (/[A-Za-z_]/.test(ch)) {
      flushPlain();
      let end = i;
      while (end < source.length && /[A-Za-z0-9_]/.test(source.charAt(end))) end += 1;
      const word = source.slice(i, end);
      const kind: TokenKind = PY_KEYWORDS.has(word)
        ? "keyword"
        : PY_BUILTINS.has(word)
          ? "builtin"
          : "plain";
      tokens.push({ kind, text: word });
      i = end;
      continue;
    }

    plain += ch;
    i += 1;
  }

  flushPlain();
  return tokens;
}

function highlightPython(code: string): ReactNode[] {
  return tokenizePython(code).map((token, index) =>
    token.kind === "plain" ? (
      <span key={index}>{token.text}</span>
    ) : (
      <span key={index} className={`tok-${token.kind}`}>
        {token.text}
      </span>
    ),
  );
}

/** Narrows an unknown JSON value to a plain object record. */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Reads a string field, falling back when absent or not a string. */
function readString(record: Record<string, unknown>, key: string, fallback = ""): string {
  const value = record[key];
  return typeof value === "string" ? value : fallback;
}

/** Reads a string array, dropping non-string entries. */
function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/** Parses the `simple` reading, returning `null` when it is missing. */
function parseSimpleChapter(value: unknown): SimpleChapter | null {
  const record = asRecord(value);
  if (!record) return null;
  return {
    intro: readString(record, "intro"),
    analogy: readString(record, "analogy"),
    pitfall: readString(record, "pitfall"),
    codeExample: readString(record, "codeExample"),
    expectedOutput: readString(record, "expectedOutput"),
  };
}

/** Parses the `deep` reading, returning `null` when it is missing. */
function parseDeepChapter(value: unknown): DeepChapter | null {
  const record = asRecord(value);
  if (!record) return null;

  const sections = Array.isArray(record.sections)
    ? record.sections.flatMap((entry) => {
        const section = asRecord(entry);
        if (!section) return [];
        return [
          {
            heading: readString(section, "heading"),
            paragraphs: readStringArray(section.paragraphs),
          },
        ];
      })
    : [];

  const glossary = Array.isArray(record.glossary)
    ? record.glossary.flatMap((entry) => {
        const item = asRecord(entry);
        if (!item) return [];
        return [
          {
            term: readString(item, "term"),
            plain: readString(item, "plain"),
            internals: readString(item, "internals"),
          },
        ];
      })
    : [];

  return {
    intro: readString(record, "intro"),
    sections,
    codeExample: readString(record, "codeExample"),
    expectedOutput: readString(record, "expectedOutput"),
    glossary,
  };
}

/**
 * Parses one external chapter pack.
 *
 * Returns `null` for invalid JSON or a missing `id`/`title`/`simple`/`deep`
 * block so the loader can skip the file instead of crashing.
 */
function parseChapter(raw: string): AcademyChapter | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  const record = asRecord(parsed);
  if (!record) return null;

  const id = readString(record, "id").trim();
  const title = readString(record, "title").trim();
  const simple = parseSimpleChapter(record.simple);
  const deep = parseDeepChapter(record.deep);
  if (id === "" || title === "" || !simple || !deep) return null;

  const minutes = record.readMinutes;
  const readMinutes =
    typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0
      ? Math.round(minutes)
      : 1;

  return {
    id,
    title,
    category: readString(record, "category", "external"),
    readMinutes,
    epubsHint: readString(record, "epubsHint"),
    simple,
    deep,
  };
}

const DONE_STORAGE_KEY = "nexforge_academy_done_v1";

function loadDone(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(DONE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const done: Record<string, boolean> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (value === true) {
        done[id] = true;
      }
    }
    return done;
  } catch {
    return {};
  }
}

function persistDone(done: Record<string, boolean>) {
  try {
    window.localStorage.setItem(DONE_STORAGE_KEY, JSON.stringify(done));
  } catch {
    // Storage may be unavailable; completion still works for this session.
  }
}

type ReaderMode = "simple" | "deep" | "glossary";

interface AcademyProps {
  settings: StudioSettings;
  onOpenSettings: () => void;
}

type AskRole = "user" | "assistant";

interface AskMessage {
  id: string;
  role: AskRole;
  content: string;
}

interface ChapterChat {
  messages: AskMessage[];
  error: string | null;
}

const EMPTY_CHAT: ChapterChat = { messages: [], error: null };

/** Cap on attached chapter text so it fits a small local Ollama context window. */
const ASK_CONTEXT_LIMIT = 3000;

/** How many retrieved chunks ride along with a RAG-assisted question. */
const RAG_TOP_K = 3;

/** Hard cap on retrieved context so the local model's window stays comfortable. */
const RAG_CONTEXT_LIMIT = 2400;

const ASK_PERSONA = [
  "You are the NexForge Academy tutor: a pragmatic, slightly sarcastic senior systems engineer.",
  "Keep paragraphs short. Lead with a concrete analogy, then the CPython internals and complexity behind it.",
  "Whenever it helps, include exactly one runnable Python example in a fenced ```python block that prints its own output.",
  "Stay anchored to the chapter the reader is on. If you are unsure, say so instead of inventing API details.",
].join(" ");

const ASK_QUICK_ACTIONS: { label: string; prompt: string }[] = [
  {
    label: "Explain simply",
    prompt: "Explain this chapter's core idea for someone new to Python, in under 150 words.",
  },
  {
    label: "Senior deep dive",
    prompt:
      "Give the senior-engineer deep dive: CPython internals, memory layout, and the complexity trade-offs that actually bite.",
  },
  {
    label: "Real-world example",
    prompt:
      "Show one realistic, runnable Python example where this chapter's idea matters in production, and explain the output.",
  },
  {
    label: "Quiz me (3 Qs)",
    prompt:
      "Quiz me with 3 short questions on this chapter. Do not reveal the answers until I reply.",
  },
];

/** Status lines cycled in the Ask AI drawer while the reply is in flight. */
const ASK_PHRASES = [
  "Re-reading this chapter…",
  "Warming up the local model…",
  "Tracing stack frames…",
  "Drafting a runnable example…",
  "Polishing the sarcasm…",
];

/** Flattens the chapter into the context block sent with every question. */
function buildChapterContext(chapter: AcademyChapter): string {
  const parts = [
    chapter.title,
    chapter.simple.intro,
    chapter.simple.analogy,
    chapter.simple.pitfall,
    chapter.deep.intro,
    ...chapter.deep.sections.flatMap((section) => [section.heading, ...section.paragraphs]),
  ];
  return parts.join("\n\n").slice(0, ASK_CONTEXT_LIMIT);
}

const ASK_FENCE_PATTERN = /```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g;

/** Renders a chat reply, turning fenced blocks into copyable code cards. */
function renderAskContent(
  content: string,
  messageId: string,
  copiedId: string | null,
  onCopy: (id: string, code: string) => void,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let block = 0;
  ASK_FENCE_PATTERN.lastIndex = 0;

  let match = ASK_FENCE_PATTERN.exec(content);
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
    cursor = ASK_FENCE_PATTERN.lastIndex;
    block += 1;
    match = ASK_FENCE_PATTERN.exec(content);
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

/** Dual-depth textbook reader with a runnable example per chapter. */
export default function Academy({ settings, onOpenSettings }: AcademyProps) {
  const [selectedId, setSelectedId] = useState(ACADEMY_CHAPTERS[0].id);
  const [mode, setMode] = useState<ReaderMode>("simple");
  const [done, setDone] = useState<Record<string, boolean>>(loadDone);
  const [snippet, setSnippet] = useState(ACADEMY_CHAPTERS[0].simple.codeExample);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TestCaseResultDto | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [externalChapters, setExternalChapters] = useState<AcademyChapter[]>([]);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [epubPath, setEpubPath] = useState("");
  const [importingEpub, setImportingEpub] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [chats, setChats] = useState<Record<string, ChapterChat>>({});
  const [askingId, setAskingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [useRag, setUseRag] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [indexStatus, setIndexStatus] = useState<string | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const askCounterRef = useRef(0);
  const askEndRef = useRef<HTMLDivElement | null>(null);

  const chapters = useMemo(
    () => [...ACADEMY_CHAPTERS, ...externalChapters],
    [externalChapters],
  );
  const index = chapters.findIndex((chapter) => chapter.id === selectedId);
  const chapter = chapters[index] ?? chapters[0];
  const example = mode === "deep" ? chapter.deep : chapter.simple;
  const highlighted = useMemo(() => highlightPython(snippet), [snippet]);
  const completedCount = chapters.filter((entry) => done[entry.id]).length;
  const chapterContext = useMemo(() => buildChapterContext(chapter), [chapter]);
  const chat = chats[chapter.id] ?? EMPTY_CHAT;
  const asking = askingId === chapter.id;
  const aiConfigured = settings.aiEndpoint.trim() !== "" && settings.aiModel.trim() !== "";

  const loadExternal = useCallback(async (announce: boolean) => {
    setImportLoading(true);
    try {
      const payloads = await invoke<string[]>("list_external_academy_chapters");
      const seen = new Set(ACADEMY_CHAPTERS.map((entry) => entry.id));
      const parsed: AcademyChapter[] = [];
      let skipped = 0;

      for (const payload of payloads) {
        const candidate = parseChapter(payload);
        if (!candidate || seen.has(candidate.id)) {
          skipped += 1;
          continue;
        }
        seen.add(candidate.id);
        parsed.push(candidate);
      }

      setExternalChapters(parsed);
      if (announce) {
        setImportStatus(
          payloads.length === 0
            ? "No external packs found in ~/.local/share/nexforge/academy/"
            : `${parsed.length} external chapter${parsed.length === 1 ? "" : "s"} loaded${
                skipped > 0 ? ` · ${skipped} skipped` : ""
              }.`,
        );
      }
    } catch (error) {
      setImportStatus(typeof error === "string" ? error : String(error));
    } finally {
      setImportLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadExternal(false);
  }, [loadExternal]);

  useEffect(() => {
    persistDone(done);
  }, [done]);

  useEffect(() => {
    const next = mode === "deep" ? chapter.deep.codeExample : chapter.simple.codeExample;
    setSnippet(next);
    setResult(null);
    setRunError(null);
  }, [chapter.id, mode]);

  useEffect(() => {
    if (!askOpen) return;
    askEndRef.current?.scrollIntoView({ block: "end" });
  }, [askOpen, chat.messages.length, asking, chapter.id]);

  function patchChat(chapterId: string, update: (current: ChapterChat) => ChapterChat) {
    setChats((prev) => ({ ...prev, [chapterId]: update(prev[chapterId] ?? EMPTY_CHAT) }));
  }

  function nextAskId(role: AskRole) {
    askCounterRef.current += 1;
    return `ask-${role}-${askCounterRef.current}`;
  }

  async function askAi(question: string) {
    const prompt = question.trim();
    if (prompt === "" || askingId !== null) return;

    const chapterId = chapter.id;
    setAskOpen(true);

    if (!aiConfigured) {
      patchChat(chapterId, (current) => ({
        ...current,
        error: "Set an endpoint and model in Settings before asking the mentor.",
      }));
      return;
    }

    let context = chapterContext;
    if (useRag) {
      try {
        const chunks = await invoke<string[]>("rag_search_academy", {
          query: `${chapter.title}: ${prompt}`,
          topK: RAG_TOP_K,
        });
        const retrieved = chunks.join("\n\n").slice(0, RAG_CONTEXT_LIMIT);
        context = retrieved.trim() === "" ? chapterContext : retrieved;
      } catch (err) {
        patchChat(chapterId, (current) => ({
          ...current,
          error: typeof err === "string" ? err : String(err),
        }));
        return;
      }
    }

    setAskingId(chapterId);
    patchChat(chapterId, (current) => ({
      messages: [...current.messages, { id: nextAskId("user"), role: "user", content: prompt }],
      error: null,
    }));

    try {
      const reply = await invoke<string>("ask_ai_mentor", {
        provider: settings.aiProvider,
        endpoint: settings.aiEndpoint,
        model: settings.aiModel,
        apiKey: settings.aiApiKey,
        systemPrompt: ASK_PERSONA,
        userPrompt: `Chapter: ${chapter.title}\n\nContext:\n${context}\n\nQuestion: ${prompt}`,
      });
      patchChat(chapterId, (current) => ({
        messages: [
          ...current.messages,
          { id: nextAskId("assistant"), role: "assistant", content: reply },
        ],
        error: null,
      }));
    } catch (err) {
      patchChat(chapterId, (current) => ({
        ...current,
        error: typeof err === "string" ? err : String(err),
      }));
    } finally {
      setAskingId((current) => (current === chapterId ? null : current));
    }
  }

  async function copyAskCode(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1400);
    } catch {
      patchChat(chapter.id, (current) => ({
        ...current,
        error: "Clipboard access is unavailable in this window.",
      }));
    }
  }

  async function handleImportEpub() {
    const path = epubPath.trim();
    if (path === "" || importingEpub) return;
    setImportingEpub(true);
    setImportStatus(null);
    try {
      const status = await invoke<string>("import_epub_to_academy", { epubPath: path });
      setImportStatus(status);
      await loadExternal(false);
    } catch (err) {
      setImportStatus(typeof err === "string" ? err : String(err));
    } finally {
      setImportingEpub(false);
    }
  }

  async function handleIndex() {
    if (indexing) return;
    setIndexing(true);
    setIndexStatus(null);
    try {
      const count = await invoke<number>("rag_index_academy");
      setIndexStatus(`Indexed ${count} chunk${count === 1 ? "" : "s"}.`);
      setUseRag(true);
    } catch (err) {
      setIndexStatus(typeof err === "string" ? err : String(err));
    } finally {
      setIndexing(false);
    }
  }

  function go(delta: number) {
    const next = chapters[index + delta];
    if (next) {
      setSelectedId(next.id);
    }
  }

  function toggleDone() {
    setDone((prev) => ({ ...prev, [chapter.id]: !prev[chapter.id] }));
  }

  function handleScroll() {
    const editor = editorRef.current;
    const highlight = highlightRef.current;
    if (!editor || !highlight) return;
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
  }

  async function handleRun() {
    if (running) return;
    setRunning(true);
    setRunError(null);
    try {
      const response = await invoke<TestCaseResultDto>("run_custom_stdin", {
        source: snippet,
        stdin: "",
      });
      setResult(response);
    } catch (err) {
      setResult(null);
      setRunError(typeof err === "string" ? err : String(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="nf-academy">
      <aside className="nf-academy-list" aria-label="Chapters">
        <div className="nf-academy-list-head">
          <span>Textbook</span>
          <span>
            {completedCount}/{chapters.length}
          </span>
        </div>

        {chapters.map((entry) => (
          <button
            key={entry.id}
            className={`nf-academy-item ${entry.id === chapter.id ? "active" : ""}`}
            onClick={() => setSelectedId(entry.id)}
            aria-current={entry.id === chapter.id ? "true" : undefined}
          >
            <div className="nf-academy-item-top">
              <span className="nf-academy-item-title">{entry.title}</span>
              <span className="nf-academy-check">{done[entry.id] ? "✓" : ""}</span>
            </div>
            <div className="nf-academy-meta">
              <span className="nf-tag">{entry.category}</span>
              <span>{entry.readMinutes} min</span>
            </div>
          </button>
        ))}

        <div className="nf-academy-import">
          <button
            className="nf-topbar-btn"
            onClick={() => {
              setImportOpen((open) => !open);
              void loadExternal(true);
            }}
            aria-expanded={importOpen}
            disabled={importLoading}
          >
            {importLoading
              ? "Scanning..."
              : importOpen
                ? "Hide import path"
                : "Import chapter packs"}
          </button>
          {importOpen && (
            <>
              <p className="nf-muted nf-home-note">
                Drop EPUB/JSON packs into{" "}
                <code className="nf-inline-code">~/.local/share/nexforge/academy/</code>.
              </p>
              <div className="nf-academy-import-form">
                <input
                  className="nf-epub-input"
                  type="text"
                  value={epubPath}
                  onChange={(event) => setEpubPath(event.target.value)}
                  placeholder="~/Downloads/py4e.epub"
                  aria-label="Path to an EPUB file"
                  spellCheck={false}
                />
                <button
                  className="nf-topbar-btn"
                  onClick={() => void handleImportEpub()}
                  disabled={importingEpub || epubPath.trim() === ""}
                >
                  {importingEpub ? "Importing…" : "Import EPUB"}
                </button>
              </div>
            </>
          )}
          {importStatus && (
            <p className="nf-muted nf-home-note" role="status">
              {importStatus}
            </p>
          )}
        </div>
      </aside>

      <section className="nf-academy-reader">
        <header className="nf-academy-head">
          <h1>{chapter.title}</h1>
          <div className="nf-tags">
            <span className="nf-tag">{chapter.category}</span>
            <span className="nf-tag">{chapter.readMinutes} min read</span>
            {done[chapter.id] && <span className="nf-tag nf-tag-easy">completed</span>}
          </div>
          <p className="nf-muted nf-home-note">{chapter.epubsHint}</p>
        </header>

        <div className="nf-academy-modes" role="tablist" aria-label="Reading depth">
          <button
            className={`nf-pill ${mode === "simple" ? "active" : ""}`}
            onClick={() => setMode("simple")}
            role="tab"
            aria-selected={mode === "simple"}
          >
            Simple (Human)
          </button>
          <button
            className={`nf-pill ${mode === "deep" ? "active" : ""}`}
            onClick={() => setMode("deep")}
            role="tab"
            aria-selected={mode === "deep"}
          >
            Deep Dive (Senior)
          </button>
          <button
            className={`nf-pill ${mode === "glossary" ? "active" : ""}`}
            onClick={() => setMode("glossary")}
            role="tab"
            aria-selected={mode === "glossary"}
          >
            Glossary
          </button>
          <span className="nf-subtoolbar-spacer" />
          <button
            className={`nf-topbar-btn ${askOpen ? "active" : ""}`}
            onClick={() => setAskOpen((open) => !open)}
            aria-expanded={askOpen}
            title="Ask the AI mentor about this chapter"
          >
            Ask AI
          </button>
        </div>

        {mode === "simple" && (
          <article className="nf-academy-section">
            <p className="nf-academy-p">{chapter.simple.intro}</p>
            <div className="nf-academy-callout">
              <div className="nf-academy-callout-title">Real-world analogy</div>
              <p className="nf-academy-p">{chapter.simple.analogy}</p>
            </div>
            <div className="nf-academy-callout pitfall">
              <div className="nf-academy-callout-title">Common beginner mistake</div>
              <p className="nf-academy-p">{chapter.simple.pitfall}</p>
            </div>
          </article>
        )}

        {mode === "deep" && (
          <article className="nf-academy-section">
            <p className="nf-academy-p">{chapter.deep.intro}</p>
            {chapter.deep.sections.map((section) => (
              <div key={section.heading} className="nf-academy-section">
                <h3>{section.heading}</h3>
                {section.paragraphs.map((paragraph, position) => (
                  <p key={position} className="nf-academy-p">
                    {paragraph}
                  </p>
                ))}
              </div>
            ))}
          </article>
        )}

        {mode === "glossary" && (
          <article className="nf-academy-glossary">
            {chapter.deep.glossary.map((entry) => (
              <div key={entry.term} className="nf-glossary-entry">
                <div className="nf-glossary-term">{entry.term}</div>
                <p className="nf-academy-p">{entry.plain}</p>
                <p className="nf-academy-p nf-glossary-internals">{entry.internals}</p>
              </div>
            ))}
          </article>
        )}

        {mode !== "glossary" && (
          <div className="nf-academy-section">
            <h3>Run it yourself</h3>
            <div className="nf-editor-box nf-academy-editor">
              <div className="nf-editor-stack">
                <pre className="editor-highlight" ref={highlightRef} aria-hidden="true">{highlighted}</pre>
                <textarea
                  className="nf-editor-textarea"
                  ref={editorRef}
                  value={snippet}
                  onChange={(event) => setSnippet(event.target.value)}
                  onScroll={handleScroll}
                  spellCheck={false}
                  wrap="off"
                  aria-label="Chapter example source"
                />
              </div>
            </div>

            <div className="nf-academy-actions">
              <button className="nf-run" onClick={() => void handleRun()} disabled={running}>
                {running ? "Running..." : "Run Example"}
              </button>
              <button
                className="nf-topbar-btn"
                onClick={() => setSnippet(example.codeExample)}
              >
                Reset snippet
              </button>
            </div>

            <div>
              <div className="nf-io-label">expected output</div>
              <pre className="nf-academy-expected">{example.expectedOutput}</pre>
            </div>

            {runError && (
              <div className="nf-error">
                <strong>Error:</strong> {runError}
              </div>
            )}

            {result && (
              <div className={`nf-scratch-result ${result.passed ? "pass" : "fail"}`}>
                <div className="nf-stats">
                  <span>
                    <strong>{result.passed ? "OK" : "ERROR"}</strong>
                  </span>
                  <span>Exit: {result.exit_code ?? "killed"}</span>
                  <span>Time: {result.duration_ms}ms</span>
                </div>
                <div className="nf-io-grid">
                  <div className="nf-io">
                    <div className="nf-io-label">stdout</div>
                    <pre>{result.actual_stdout || "(empty)"}</pre>
                  </div>
                  <div className="nf-io">
                    <div className="nf-io-label">stderr</div>
                    <pre>{result.stderr || "(empty)"}</pre>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <footer className="nf-academy-actions">
          <button className="nf-topbar-btn" onClick={() => go(-1)} disabled={index <= 0}>
            ← Prev
          </button>
          <button
            className="nf-topbar-btn"
            onClick={() => go(1)}
            disabled={index >= chapters.length - 1}
          >
            Next →
          </button>
          <span className="nf-subtoolbar-spacer" />
          <button
            className={`nf-topbar-btn ${done[chapter.id] ? "active" : ""}`}
            onClick={toggleDone}
            aria-pressed={Boolean(done[chapter.id])}
          >
            {done[chapter.id] ? "Completed ✓" : "Mark Complete"}
          </button>
        </footer>
      </section>

      {askOpen && (
        <aside className="nf-academy-ai" aria-label="Ask AI about this chapter">
          <div className="nf-academy-ai-head">
            <span className="nf-academy-ai-title">Ask AI</span>
            <span className="nf-academy-context-badge" title={chapter.title}>
              {chapter.title} · {chapterContext.length} chars
            </span>
            <button
              className="nf-topbar-btn"
              onClick={() => setAskOpen(false)}
              aria-label="Close Ask AI drawer"
            >
              ✕
            </button>
          </div>

          <div className="nf-academy-ai-actions">
            <button
              className="nf-topbar-btn"
              onClick={() => void handleIndex()}
              disabled={indexing}
              title="Embed the unpacked chapter packs into a local index"
            >
              {indexing ? "Indexing…" : "Index Books"}
            </button>
            <label className="nf-muted nf-home-note">
              <input
                type="checkbox"
                checked={useRag}
                onChange={(event) => setUseRag(event.target.checked)}
              />{" "}
              Use RAG
            </label>
          </div>

          {indexStatus && (
            <p className="nf-muted nf-home-note" role="status">
              {indexStatus}
            </p>
          )}

          <div className="nf-academy-quick">
            {ASK_QUICK_ACTIONS.map((action) => (
              <button
                key={action.label}
                className="nf-chip"
                onClick={() => void askAi(action.prompt)}
                disabled={asking}
              >
                {action.label}
              </button>
            ))}
          </div>

          <div className="nf-academy-ai-body">
            {chat.messages.length === 0 && !chat.error && (
              <p className="nf-msg-text nf-muted">
                Ask about <strong>{chapter.title}</strong>. The chapter text is attached
                automatically, so you never have to paste it.
              </p>
            )}

            {chat.messages.map((message) => (
              <article key={message.id} className={`nf-msg ${message.role}`}>
                <div className="nf-msg-role">
                  {message.role === "user" ? "You" : "Mentor"}
                </div>
                {renderAskContent(message.content, message.id, copiedId, (id, code) => {
                  void copyAskCode(id, code);
                })}
              </article>
            ))}

            {asking && (
              <ThinkingIndicator phrases={ASK_PHRASES} label="The mentor is thinking" />
            )}

            {chat.error && (
              <div className="nf-error">
                <strong>Error:</strong> {chat.error}
                {!aiConfigured && (
                  <div className="nf-academy-ai-actions">
                    <button className="nf-topbar-btn" onClick={onOpenSettings}>
                      Open Settings
                    </button>
                  </div>
                )}
              </div>
            )}

            <div ref={askEndRef} />
          </div>

          <div className="nf-academy-ai-foot">
            <button
              className="nf-topbar-btn"
              onClick={() => patchChat(chapter.id, () => EMPTY_CHAT)}
              disabled={asking || (chat.messages.length === 0 && !chat.error)}
            >
              Clear chat
            </button>
            <span className="nf-muted nf-home-note">
              {aiConfigured
                ? `${settings.aiProvider === "ollama" ? "Ollama" : "API"} · ${settings.aiModel}`
                : "AI not configured"}
            </span>
          </div>
        </aside>
      )}
    </div>
  );
}
