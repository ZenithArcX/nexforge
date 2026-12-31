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
import type { TestCaseResultDto } from "../types";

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

/** Dual-depth textbook reader with a runnable example per chapter. */
export default function Academy() {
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
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  const chapters = useMemo(
    () => [...ACADEMY_CHAPTERS, ...externalChapters],
    [externalChapters],
  );
  const index = chapters.findIndex((chapter) => chapter.id === selectedId);
  const chapter = chapters[index] ?? chapters[0];
  const example = mode === "deep" ? chapter.deep : chapter.simple;
  const highlighted = useMemo(() => highlightPython(snippet), [snippet]);
  const completedCount = chapters.filter((entry) => done[entry.id]).length;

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
            <p className="nf-muted nf-home-note">
              Drop EPUB/JSON packs into{" "}
              <code className="nf-inline-code">~/.local/share/nexforge/academy/</code>.
            </p>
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
    </div>
  );
}
