import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

/** One imported EPUB chapter, flattened for distraction-free reading. */
interface EpubChapter {
  id: string;
  title: string;
  category: string;
  readMinutes: number;
  source: string;
  summary: string;
  codeExample: string;
}

/**
 * Stub snippets importers leave behind for code-less chapters.
 * Matched exactly, so a genuinely useful example is never hidden.
 */
const PLACEHOLDER_SNIPPETS = new Set([
  "",
  'print("hello")',
  "print('hello')",
  'print("Hello, world!")',
  "print('Hello, world!')",
  "pass",
]);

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

/**
 * Reads the theory body from a `simple` block.
 *
 * Imported packs carry a single `summary`; older ones only split the text into
 * `intro`/`analogy`/`pitfall`, so those are stitched back together in order.
 */
function readSummary(simple: Record<string, unknown>): string {
  const summary = readString(simple, "summary").trim();
  if (summary !== "") return summary;

  return [
    readString(simple, "intro"),
    readString(simple, "analogy"),
    readString(simple, "pitfall"),
  ]
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join("\n\n");
}

/** Parses one external chapter pack, returning `null` for unusable payloads. */
function parseChapter(raw: string): EpubChapter | null {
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
  if (id === "" || title === "") return null;

  const simple = asRecord(record.simple) ?? {};
  const summary = readSummary(simple);
  if (summary === "") return null;

  const minutes = record.readMinutes;
  const readMinutes =
    typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0
      ? Math.round(minutes)
      : 1;

  const code = readString(simple, "codeExample").replace(/\s+$/, "");

  return {
    id,
    title,
    category: readString(record, "category", "imported"),
    readMinutes,
    source: readString(record, "epubsHint"),
    summary,
    codeExample: PLACEHOLDER_SNIPPETS.has(code) ? "" : code,
  };
}

/** Splits a theory body into readable paragraphs. */
function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
}

/** Distraction-free reader for chapters imported from EPUB files. */
export default function EpubReader() {
  const [chapters, setChapters] = useState<EpubChapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [epubPath, setEpubPath] = useState("");
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const loadChapters = useCallback(async () => {
    setLoading(true);
    try {
      const payloads = await invoke<string[]>("list_external_academy_chapters");
      const seen = new Set<string>();
      const parsed: EpubChapter[] = [];

      for (const payload of payloads) {
        const candidate = parseChapter(payload);
        if (!candidate || seen.has(candidate.id)) continue;
        seen.add(candidate.id);
        parsed.push(candidate);
      }

      setChapters(parsed);
      setLoadError(null);
      setSelectedId((current) =>
        current !== null && parsed.some((entry) => entry.id === current)
          ? current
          : (parsed[0]?.id ?? null),
      );
    } catch (error) {
      setLoadError(typeof error === "string" ? error : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChapters();
  }, [loadChapters]);

  const index = chapters.findIndex((entry) => entry.id === selectedId);
  const chapter = index >= 0 ? chapters[index] : null;
  const paragraphs = useMemo(
    () => (chapter ? splitParagraphs(chapter.summary) : []),
    [chapter],
  );

  function go(delta: number) {
    const next = chapters[index + delta];
    if (next) setSelectedId(next.id);
  }

  async function handleImport() {
    const path = epubPath.trim();
    if (path === "" || importing) return;

    setImporting(true);
    setImportStatus(null);
    try {
      const status = await invoke<string>("import_epub_to_academy", { epubPath: path });
      setImportStatus(status);
      setEpubPath("");
      await loadChapters();
    } catch (error) {
      setImportStatus(typeof error === "string" ? error : String(error));
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="nf-reader">
      <aside className="nf-reader-list" aria-label="Imported chapters">
        <div className="nf-reader-list-head">
          <span>EPUB Library</span>
          <span>{chapters.length}</span>
        </div>

        {loading && <p className="nf-muted nf-home-note">Scanning imported packs…</p>}

        {!loading && chapters.length === 0 && (
          <p className="nf-muted nf-home-note">
            Nothing imported yet. Use the Import EPUB control below to fill this shelf.
          </p>
        )}

        {chapters.map((entry) => (
          <button
            key={entry.id}
            className={`nf-reader-item ${entry.id === chapter?.id ? "active" : ""}`}
            onClick={() => setSelectedId(entry.id)}
            aria-current={entry.id === chapter?.id ? "true" : undefined}
          >
            <span className="nf-reader-item-title">{entry.title}</span>
            <span className="nf-reader-meta">
              <span className="nf-tag">{entry.category}</span>
              <span>{entry.readMinutes} min</span>
            </span>
          </button>
        ))}

        {loadError && (
          <div className="nf-error" role="alert">
            <strong>Error:</strong> {loadError}
          </div>
        )}

        <div className="nf-reader-import">
          <label className="nf-field">
            <span className="nf-field-label">Import EPUB</span>
            <input
              className="nf-input"
              type="text"
              value={epubPath}
              onChange={(event) => setEpubPath(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleImport();
              }}
              placeholder="~/Downloads/py4e.epub"
              spellCheck={false}
              aria-label="Path to an EPUB file"
            />
          </label>
          <button
            className="nf-topbar-btn"
            onClick={() => void handleImport()}
            disabled={importing || epubPath.trim() === ""}
          >
            {importing ? "Importing…" : "Import EPUB"}
          </button>
          {importStatus && (
            <p className="nf-muted nf-home-note" role="status">
              {importStatus}
            </p>
          )}
          <p className="nf-muted nf-home-note">
            Packs also load automatically from{" "}
            <code className="nf-inline-code">~/.local/share/nexforge/academy/</code>.
          </p>
        </div>
      </aside>

      <section className="nf-reader-pane">
        {chapter ? (
          <article className="nf-reader-article">
            <header className="nf-reader-head">
              <h1>{chapter.title}</h1>
              <div className="nf-tags">
                <span className="nf-tag">{chapter.category}</span>
                <span className="nf-tag">{chapter.readMinutes} min read</span>
              </div>
              {chapter.source !== "" && (
                <p className="nf-muted nf-home-note">{chapter.source}</p>
              )}
            </header>

            {paragraphs.map((paragraph, position) => (
              <p key={position} className="nf-reader-p">
                {paragraph}
              </p>
            ))}

            {chapter.codeExample !== "" && (
              <pre className="nf-reader-code">{chapter.codeExample}</pre>
            )}

            <footer className="nf-reader-actions">
              <button
                className="nf-topbar-btn"
                onClick={() => go(-1)}
                disabled={index <= 0}
              >
                ← Prev
              </button>
              <button
                className="nf-topbar-btn"
                onClick={() => go(1)}
                disabled={index < 0 || index >= chapters.length - 1}
              >
                Next →
              </button>
              <span className="nf-subtoolbar-spacer" />
              <span className="nf-muted nf-home-note">
                {index + 1} / {chapters.length}
              </span>
            </footer>
          </article>
        ) : (
          <div className="nf-reader-empty">
            <h1>EPUB Reader</h1>
            <p className="nf-reader-p">
              {loading
                ? "Looking for imported chapters…"
                : "Nothing imported yet. Paste the path to an EPUB file in the sidebar and choose Import EPUB."}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
