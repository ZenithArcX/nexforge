import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

/** Normalizes a snippet so line-ending and padding noise never hides real code. */
function normalizeSnippet(code: string): string {
  return code.replace(/\r\n?/g, "\n").trim();
}

/**
 * Stub snippets importers leave behind for code-less chapters.
 * Compared after normalization, so a genuinely useful example is never hidden.
 */
const PLACEHOLDER_SNIPPETS = new Set(
  [
    "",
    "pass",
    'print("hello")',
    "print('hello')",
    'print("Hello, world!")',
    "print('Hello, world!')",
    "# Edit and run your experiment here\nprint('ready')",
  ].map(normalizeSnippet),
);

/** True when the chapter only carries the importer's stub or an empty body. */
function isPlaceholderSnippet(code: string): boolean {
  const normalized = normalizeSnippet(code);
  return (
    PLACEHOLDER_SNIPPETS.has(normalized) ||
    normalized.startsWith("# Edit and run your experiment here")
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

  const rawCode = readString(simple, "codeExample");
  const code = isPlaceholderSnippet(rawCode) ? "" : rawCode.replace(/\s+$/, "");

  return {
    id,
    title,
    category: readString(record, "category", "imported"),
    readMinutes,
    source: readString(record, "epubsHint"),
    summary,
    codeExample: code,
  };
}

/** Splits a theory body into readable paragraphs. */
function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
}

/** Which reading layout the reader is showing. */
type ViewMode = "chapter" | "full";

/** Reading position remembered for one book/category. */
interface SavedLocation {
  chapterId: string;
  scrollTop: number;
  mode: ViewMode;
}

/** All remembered reading positions, keyed by book/category. */
interface StoredLocations {
  lastCategory: string | null;
  books: Record<string, SavedLocation>;
}

/** localStorage bucket for EPUB reading positions. */
const LOCATION_KEY = "nexforge_epub_location_v1";

/** Rough EPUB-style location unit: one per ~1k characters of prose. */
const CHARS_PER_LOCATION = 1000;

function isViewMode(value: unknown): value is ViewMode {
  return value === "chapter" || value === "full";
}

/** Reads the persisted positions, tolerating missing or damaged payloads. */
function readLocations(): StoredLocations {
  const empty: StoredLocations = { lastCategory: null, books: {} };
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(LOCATION_KEY);
  } catch {
    return empty;
  }
  if (raw === null) return empty;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return empty;
  }

  const record = asRecord(parsed);
  if (!record) return empty;

  const books: Record<string, SavedLocation> = {};
  for (const [category, value] of Object.entries(asRecord(record.books) ?? {})) {
    const entry = asRecord(value);
    if (!entry) continue;
    const chapterId = readString(entry, "chapterId");
    if (chapterId === "") continue;
    const scrollTop = entry.scrollTop;
    books[category] = {
      chapterId,
      scrollTop:
        typeof scrollTop === "number" && Number.isFinite(scrollTop) && scrollTop > 0
          ? scrollTop
          : 0,
      mode: isViewMode(entry.mode) ? entry.mode : "chapter",
    };
  }

  const lastCategory = readString(record, "lastCategory");
  return { lastCategory: lastCategory === "" ? null : lastCategory, books };
}

/** Persists reading positions; storage failures degrade to no memory. */
function writeLocations(store: StoredLocations): void {
  try {
    window.localStorage.setItem(LOCATION_KEY, JSON.stringify(store));
  } catch {
    // Private mode or a full quota: remembering the position is best effort.
  }
}

/** Total location units for a book, clamped to at least one. */
function countLocations(chapters: EpubChapter[]): number {
  const characters = chapters.reduce(
    (total, entry) => total + entry.summary.length + entry.codeExample.length,
    0,
  );
  return Math.max(1, Math.ceil(characters / CHARS_PER_LOCATION));
}

/**
 * Mirrors `slugify` in `scripts/epub_to_academy.py`, so an import can select the
 * chapters belonging to the book that was just unpacked.
 */
function slugifyBookName(path: string): string {
  const fileName = path.split(/[\\/]/).pop() ?? "";
  const stem = fileName.replace(/\.epub$/i, "");
  const slug = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug === "" ? "chapter" : slug;
}

/** Distraction-free reader for chapters imported from EPUB files. */
export default function EpubReader() {
  const [chapters, setChapters] = useState<EpubChapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [epubPath, setEpubPath] = useState("");
  const [importing, setImporting] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  /** Path of the book imported in this session, shown as an active-book pill. */
  const [loadedBook, setLoadedBook] = useState<string | null>(null);
  /** Which reading layout is on screen. */
  const [mode, setMode] = useState<ViewMode>("chapter");
  /** Focus (maximize) mode: the reading pane fills the window. */
  const [focused, setFocused] = useState(false);
  /** Live scroll progress of the reading pane, 0–1. */
  const [scrollFraction, setScrollFraction] = useState(0);

  const paneRef = useRef<HTMLDivElement | null>(null);
  const storeRef = useRef<StoredLocations | null>(null);
  const restoredRef = useRef(false);
  const pendingScrollRef = useRef<number | null>(null);
  const pendingSectionRef = useRef<number | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const scrollTopRef = useRef(0);
  const liveRef = useRef<{ category: string | null; chapterId: string | null; mode: ViewMode }>({
    category: null,
    chapterId: null,
    mode: "chapter",
  });

  /** Remembers one book's position, tolerating unavailable storage. */
  const persistLocation = useCallback((category: string, location: SavedLocation) => {
    const store = storeRef.current ?? (storeRef.current = readLocations());
    store.books[category] = location;
    store.lastCategory = category;
    writeLocations(store);
  }, []);

  /** Writes the live position for the book currently on screen. */
  const flushLocation = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const live = liveRef.current;
    if (live.category === null || live.chapterId === null) return;
    persistLocation(live.category, {
      chapterId: live.chapterId,
      mode: live.mode,
      scrollTop: paneRef.current?.scrollTop ?? scrollTopRef.current,
    });
  }, [persistLocation]);

  /** Debounces writes so a fast scroll wheel never thrashes localStorage. */
  const scheduleFlush = useCallback(() => {
    if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      flushLocation();
    }, 200);
  }, [flushLocation]);

  /** Throttles progress updates to one per animation frame. */
  const handleScroll = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const pane = paneRef.current;
      if (!pane) return;
      scrollTopRef.current = pane.scrollTop;
      const max = pane.scrollHeight - pane.clientHeight;
      setScrollFraction(max > 0 ? Math.min(1, Math.max(0, pane.scrollTop / max)) : 0);
      scheduleFlush();
    });
  }, [scheduleFlush]);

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

      if (!restoredRef.current) {
        restoredRef.current = true;
        const remembered = storeRef.current ?? readLocations();
        storeRef.current = remembered;
        const preferredCategory =
          remembered.lastCategory !== null &&
          parsed.some((entry) => entry.category === remembered.lastCategory)
            ? remembered.lastCategory
            : null;
        const bookCategory = preferredCategory ?? parsed[0]?.category ?? null;
        const saved = bookCategory !== null ? remembered.books[bookCategory] : undefined;
        const firstOfBook =
          parsed.find((entry) => entry.category === bookCategory)?.id ?? parsed[0]?.id ?? null;
        const savedChapter =
          saved && parsed.some((entry) => entry.id === saved.chapterId) ? saved.chapterId : null;

        setSelectedId(savedChapter ?? firstOfBook);
        setMode(saved?.mode ?? "chapter");
        pendingScrollRef.current = saved?.scrollTop ?? 0;
      } else {
        setSelectedId((current) =>
          current !== null && parsed.some((entry) => entry.id === current)
            ? current
            : (parsed[0]?.id ?? null),
        );
      }

      return parsed;
    } catch (error) {
      setLoadError(typeof error === "string" ? error : String(error));
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChapters();
  }, [loadChapters]);

  const index = chapters.findIndex((entry) => entry.id === selectedId);
  const chapter = index >= 0 ? chapters[index] : null;
  const activeCategory = chapter?.category ?? null;
  const bookChapters = useMemo(
    () =>
      activeCategory === null
        ? []
        : chapters.filter((entry) => entry.category === activeCategory),
    [chapters, activeCategory],
  );
  const totalLocations = useMemo(() => countLocations(bookChapters), [bookChapters]);
  const paragraphs = useMemo(
    () => (chapter ? splitParagraphs(chapter.summary) : []),
    [chapter],
  );
  const bookParagraphs = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const entry of bookChapters) {
      map.set(entry.id, splitParagraphs(entry.summary));
    }
    return map;
  }, [bookChapters]);
  /** File name of the active EPUB, or `null` before anything is loaded. */
  const loadedBookName = useMemo(() => {
    const fromSession = loadedBook?.trim() ?? "";
    if (fromSession !== "") {
      const parts = fromSession.split(/[\\/]/);
      return parts[parts.length - 1] || fromSession;
    }
    const hint = chapter?.source.trim() ?? "";
    if (hint === "") return null;
    const match = hint.match(/([^\\/]+\.epub)\b/i);
    return match ? match[1] : hint;
  }, [loadedBook, chapter]);

  const percent = Math.round(scrollFraction * 100);
  const currentLocation = Math.max(
    1,
    Math.min(totalLocations, Math.round(scrollFraction * totalLocations)),
  );

  /** Scrolls the reading pane to the full-book section at `position`. */
  function scrollToSection(position: number) {
    const pane = paneRef.current;
    if (!pane) return;
    const target = pane.querySelector<HTMLElement>(`#epub-sec-${position}`);
    if (!target) return;
    const offset = target.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    pane.scrollTo({ top: pane.scrollTop + offset - 8, behavior: "smooth" });
  }

  /** Opens a chapter, resuming a saved offset only for a genuine re-entry. */
  function selectChapter(id: string) {
    const target = chapters.find((entry) => entry.id === id);
    if (!target) return;

    if (target.category === activeCategory) {
      setSelectedId(id);
      if (mode === "full") {
        const position = bookChapters.findIndex((entry) => entry.id === id);
        if (position >= 0) scrollToSection(position);
      } else {
        pendingScrollRef.current = 0;
      }
      return;
    }

    flushLocation();
    const saved = storeRef.current?.books[target.category];
    const nextMode = saved?.mode ?? "chapter";
    setSelectedId(id);
    setMode(nextMode);

    if (nextMode === "full") {
      const position = chapters
        .filter((entry) => entry.category === target.category)
        .findIndex((entry) => entry.id === id);
      pendingSectionRef.current = position >= 0 ? position : null;
      if (position < 0) pendingScrollRef.current = 0;
    } else {
      pendingScrollRef.current = saved !== undefined && saved.chapterId === id ? saved.scrollTop : 0;
    }
  }

  /** Swaps the reading layout without losing the current book position. */
  function changeMode(next: ViewMode) {
    if (next === mode) return;
    flushLocation();
    setScrollFraction(0);
    if (next === "full") {
      const position = bookChapters.findIndex((entry) => entry.id === selectedId);
      if (position >= 0) {
        pendingSectionRef.current = position;
      } else {
        pendingScrollRef.current = 0;
      }
    } else {
      pendingScrollRef.current = 0;
    }
    setMode(next);
  }

  function go(delta: number) {
    const next = chapters[index + delta];
    if (next) selectChapter(next.id);
  }

  // Restore the saved reading offset once the new layout is committed.
  useEffect(() => {
    const pending = pendingScrollRef.current;
    if (pending === null) return;
    pendingScrollRef.current = null;
    const pane = paneRef.current;
    if (!pane) return;
    const max = Math.max(0, pane.scrollHeight - pane.clientHeight);
    const top = Math.min(Math.max(pending, 0), max);
    pane.scrollTop = top;
    scrollTopRef.current = top;
    setScrollFraction(max > 0 ? Math.min(1, Math.max(0, top / max)) : 0);
  }, [selectedId, mode, chapters]);

  // Full Book mode: glide to the requested section after a layout swap.
  useEffect(() => {
    const position = pendingSectionRef.current;
    if (position === null) return;
    pendingSectionRef.current = null;
    scrollToSection(position);
  }, [selectedId, mode, chapters]);

  // Keep the last read chapter, mode, and offset pinned to this book.
  useEffect(() => {
    liveRef.current = { category: activeCategory, chapterId: selectedId, mode };
    if (activeCategory === null || selectedId === null) return;
    persistLocation(activeCategory, {
      chapterId: selectedId,
      mode,
      scrollTop: paneRef.current?.scrollTop ?? scrollTopRef.current,
    });
  }, [activeCategory, selectedId, mode, persistLocation]);

  // `F` toggles focus mode; `Esc` leaves it. Ignored while typing.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (event.key === "Escape" && focused) {
        setFocused(false);
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        setFocused((value) => !value);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [focused]);

  // Persist the final offset and drop pending work when the reader unmounts.
  useEffect(() => {
    return () => {
      flushLocation();
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    };
  }, [flushLocation]);

  /** Opens the native picker and drops the chosen path into the input. */
  async function handleBrowse() {
    if (browsing) return;

    setBrowsing(true);
    setImportStatus(null);
    try {
      const picked = await invoke<string | null>("pick_epub_file");
      if (typeof picked === "string" && picked.trim() !== "") {
        setEpubPath(picked.trim());
      }
    } catch (error) {
      setImportStatus(typeof error === "string" ? error : String(error));
    } finally {
      setBrowsing(false);
    }
  }

  async function handleImport() {
    const path = epubPath.trim();
    if (path === "" || importing) return;

    setImporting(true);
    setImportStatus(null);
    try {
      const status = await invoke<string>("import_epub_to_academy", { epubPath: path });
      setImportStatus(status);
      setLoadedBook(path);
      const refreshed = await loadChapters();

      // Jump straight into the freshly unpacked book when it shows up.
      const category = slugifyBookName(path);
      const firstOfBook = refreshed.find((entry) => entry.category === category);
      if (firstOfBook) {
        setMode("chapter");
        pendingScrollRef.current = 0;
        setSelectedId(firstOfBook.id);
      }
    } catch (error) {
      setImportStatus(typeof error === "string" ? error : String(error));
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className={`nf-reader ${focused ? "nf-reader-focus" : ""}`}>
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
            onClick={() => selectChapter(entry.id)}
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

        <p className="nf-muted nf-home-note">
          Packs load from{" "}
          <code className="nf-inline-code">~/.local/share/nexforge/academy/</code>.
        </p>
      </aside>

      <section className="nf-reader-pane">
        {/* Sticky reading top bar: EPUB picker, view mode, location, focus. */}
        <div className="nf-reader-toolbar nf-reader-topbar">
          <div className="nf-reader-epub">
            <button
              className="nf-topbar-btn"
              onClick={() => void handleBrowse()}
              disabled={browsing}
              title="Pick an EPUB with the system file dialog"
            >
              {browsing ? "Browsing…" : "Browse EPUB"}
            </button>
            <input
              className="nf-input nf-reader-path"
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
            <button
              className="nf-topbar-run"
              onClick={() => void handleImport()}
              disabled={importing || epubPath.trim() === ""}
              title="Unpack this EPUB into the Academy shelf"
            >
              {importing ? "Importing…" : "Import"}
            </button>
            <span
              className={`nf-reader-book-pill ${loadedBookName !== null ? "loaded" : ""}`}
              title={
                loadedBook?.trim() ||
                chapter?.source ||
                "No EPUB imported in this session"
              }
            >
              {loadedBookName ?? "No EPUB loaded"}
            </span>
          </div>

          <span className="nf-reader-toolbar-spacer" />

          <div className="nf-segmented" role="group" aria-label="Reading view mode">
            <button
              className={`nf-segment ${mode === "chapter" ? "active" : ""}`}
              onClick={() => changeMode("chapter")}
              aria-pressed={mode === "chapter"}
              disabled={chapter === null}
              title="Read one part at a time with Prev / Next"
            >
              Parts
            </button>
            <button
              className={`nf-segment ${mode === "full" ? "active" : ""}`}
              onClick={() => changeMode("full")}
              aria-pressed={mode === "full"}
              disabled={bookChapters.length === 0}
              title="Scroll the whole EPUB continuously"
            >
              Full EPUB
            </button>
          </div>

          {chapter !== null && (
            <div className="nf-reader-location" aria-label="Reading location">
              <span className="nf-reader-loc-pill">
                Loc {currentLocation} / {totalLocations} · {percent}%
              </span>
              <span className="nf-reader-loc-bar" aria-hidden="true">
                <span style={{ width: `${percent}%` }} />
              </span>
            </div>
          )}

          <button
            className={`nf-topbar-btn ${focused ? "active" : ""}`}
            onClick={() => setFocused((value) => !value)}
            aria-pressed={focused}
            title="Toggle focus mode (F, Esc to leave)"
          >
            {focused ? "Exit Focus" : "Focus"}
          </button>
        </div>

        {importStatus && (
          <p className="nf-reader-status nf-muted" role="status">
            {importStatus}
          </p>
        )}

        <div className="nf-reader-scroll" ref={paneRef} onScroll={handleScroll}>
          {mode === "full" && bookChapters.length > 0 ? (
            <div className="nf-reader-fullbook">
              {bookChapters.map((entry, position) => (
                <section
                  key={entry.id}
                  id={`epub-sec-${position}`}
                  className="nf-reader-section"
                >
                  <header className="nf-reader-section-head">
                    <h2>{entry.title}</h2>
                    <div className="nf-tags">
                      <span className="nf-tag">{entry.category}</span>
                      <span className="nf-tag">{entry.readMinutes} min read</span>
                      <span className="nf-tag">
                        {position + 1} / {bookChapters.length}
                      </span>
                    </div>
                  </header>
                  {(bookParagraphs.get(entry.id) ?? []).map((paragraph, paragraphIndex) => (
                    <p key={paragraphIndex} className="nf-reader-p">
                      {paragraph}
                    </p>
                  ))}
                  {entry.codeExample !== "" && (
                    <pre className="nf-reader-code">{entry.codeExample}</pre>
                  )}
                </section>
              ))}
            </div>
          ) : chapter ? (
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
                  : "Nothing imported yet. Use Browse EPUB in the top bar (or paste a path) and choose Import."}
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
