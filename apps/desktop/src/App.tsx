import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";

interface ProblemSummaryDto {
  id: string;
  title: string;
  prompt: string;
  starter_code: string;
  topic: string;
  difficulty: string;
  hint: string;
  test_count: number;
  attempts: number;
  best_score_percent: number;
  completed: boolean;
}

interface TestCaseResultDto {
  test_id: string;
  passed: boolean;
  status: string;
  hidden: boolean;
  stdin: string | null;
  expected_stdout: string | null;
  actual_stdout: string;
  stderr: string;
  exit_code: number | null;
  duration_ms: number;
}

interface SubmissionResponse {
  passed: boolean;
  score_percent: number;
  passed_count: number;
  total_count: number;
  attempts: number;
  best_score_percent: number;
  completed: boolean;
  results: TestCaseResultDto[];
}

function renderPrompt(text: string) {
  return text.split(/(`[^`]+`)/g).map((part, i) =>
    part.startsWith("`") && part.endsWith("`") ? (
      <code key={i} className="nf-inline-code">
        {part.slice(1, -1)}
      </code>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

const DRAFTS_STORAGE_KEY = "nexforge_drafts_v1";

function loadStoredDrafts(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const drafts: Record<string, string> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value === "string") {
        drafts[id] = value;
      }
    }
    return drafts;
  } catch {
    return {};
  }
}

function persistDrafts(drafts: Record<string, string>) {
  try {
    window.localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Storage may be unavailable or full; drafts still work for this session.
  }
}

export default function App() {
  const [problems, setProblems] = useState<ProblemSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>(loadStoredDrafts);
  const [hintOpen, setHintOpen] = useState(false);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SubmissionResponse | null>(null);
  const [search, setSearch] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState<string | null>(null);
  const [topicFilter, setTopicFilter] = useState<string | null>(null);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [customStdin, setCustomStdin] = useState("");
  const [customResult, setCustomResult] = useState<TestCaseResultDto | null>(null);
  const [customRunning, setCustomRunning] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    invoke<ProblemSummaryDto[]>("list_problems")
      .then((list) => {
        if (!active) return;
        setProblems(list);
        if (list.length > 0) {
          setSelectedId(list[0].id);
          setDrafts((prev) => {
            const next = { ...prev };
            for (const p of list) {
              if (next[p.id] === undefined) {
                next[p.id] = p.starter_code;
              }
            }
            return next;
          });
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(typeof err === "string" ? err : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    persistDrafts(drafts);
  }, [drafts]);

  const selected = problems.find((p) => p.id === selectedId) ?? null;
  const source = selected ? (drafts[selected.id] ?? selected.starter_code) : "";
  const lineNumbers = source.split("\n").map((_, index) => index + 1);

  const solvedCount = problems.filter((p) => p.completed).length;
  const solvedPercent =
    problems.length === 0 ? 0 : Math.round((solvedCount * 100) / problems.length);
  const difficulties = Array.from(new Set(problems.map((p) => p.difficulty))).sort();
  const topics = Array.from(new Set(problems.map((p) => p.topic))).sort();

  const query = search.trim().toLowerCase();
  const visibleProblems = problems.filter((problem) => {
    const matchesSearch =
      query === "" ||
      problem.title.toLowerCase().includes(query) ||
      problem.topic.toLowerCase().includes(query) ||
      problem.difficulty.toLowerCase().includes(query);
    const matchesDifficulty =
      difficultyFilter === null || problem.difficulty === difficultyFilter;
    const matchesTopic = topicFilter === null || problem.topic === topicFilter;
    return matchesSearch && matchesDifficulty && matchesTopic;
  });

  function selectProblem(problem: ProblemSummaryDto) {
    setSelectedId(problem.id);
    setHintOpen(false);
    setOutcome(null);
    setError(null);
    setCustomResult(null);
    setCustomError(null);
  }

  function updateSource(value: string) {
    if (!selected) return;
    setDrafts((prev) => ({ ...prev, [selected.id]: value }));
  }

  function resetStarter() {
    if (!selected) return;
    updateSource(selected.starter_code);
  }

  async function handleRun() {
    if (!selected || running) return;
    setRunning(true);
    setError(null);
    try {
      const response = await invoke<SubmissionResponse>("run_catalog_submission", {
        problemId: selected.id,
        source,
      });
      setOutcome(response);
      setProblems((prev) =>
        prev.map((p) =>
          p.id === selected.id
            ? {
                ...p,
                attempts: response.attempts,
                best_score_percent: response.best_score_percent,
                completed: response.completed,
              }
            : p,
        ),
      );
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
      setOutcome(null);
    } finally {
      setRunning(false);
    }
  }

  async function handleRunCustom() {
    if (!selected || customRunning) return;
    setCustomRunning(true);
    setCustomError(null);
    try {
      const response = await invoke<TestCaseResultDto>("run_custom_stdin", {
        source,
        stdin: customStdin,
      });
      setCustomResult(response);
    } catch (err) {
      setCustomResult(null);
      setCustomError(typeof err === "string" ? err : String(err));
    } finally {
      setCustomRunning(false);
    }
  }

  function handleEditorKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void handleRun();
      return;
    }

    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const lineStart = source.lastIndexOf("\n", start - 1) + 1;
      const currentLine = source.slice(lineStart, start);
      const leading = currentLine.match(/^[ \t]*/)?.[0] ?? "";
      const indent = currentLine.trimEnd().endsWith(":") ? `${leading}    ` : leading;
      const next = `${source.slice(0, start)}\n${indent}${source.slice(end)}`;
      updateSource(next);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 1 + indent.length;
      });
      return;
    }

    if (e.key === "Tab") {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const indent = "    ";
      const next = source.slice(0, start) + indent + source.slice(end);
      updateSource(next);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + indent.length;
      });
    }
  }

  function handleEditorScroll() {
    const editor = editorRef.current;
    const gutter = gutterRef.current;
    if (editor && gutter) {
      gutter.scrollTop = editor.scrollTop;
    }
  }

  return (
    <div className="nf-layout">
      <aside className="nf-sidebar">
        <div className="nf-brand">
          <h1>NexForge</h1>
          <span className="nf-subtitle">Local Python Lab</span>
        </div>

        <div className="nf-progress-block">
          <div className="nf-progress-head">
            <span className="nf-solved">
              {solvedCount} / {problems.length} solved
            </span>
            <span className="nf-progress-pct">{solvedPercent}%</span>
          </div>
          <div
            className="nf-progress"
            role="progressbar"
            aria-valuenow={solvedPercent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="nf-progress-fill" style={{ width: `${solvedPercent}%` }} />
          </div>
        </div>

        <div className="nf-filters">
          <input
            className="nf-search"
            type="search"
            value={search}
            placeholder="Search problems"
            onChange={(event) => setSearch(event.target.value)}
          />
          <div className="nf-filter-group">
            <span className="nf-filter-label">difficulty</span>
            <div className="nf-pills">
              <button
                className={`nf-pill ${difficultyFilter === null ? "active" : ""}`}
                onClick={() => setDifficultyFilter(null)}
              >
                all
              </button>
              {difficulties.map((difficulty) => (
                <button
                  key={difficulty}
                  className={`nf-pill ${difficultyFilter === difficulty ? "active" : ""}`}
                  onClick={() => setDifficultyFilter(difficulty)}
                >
                  {difficulty}
                </button>
              ))}
            </div>
          </div>
          <div className="nf-filter-group">
            <span className="nf-filter-label">topic</span>
            <div className="nf-pills">
              <button
                className={`nf-pill ${topicFilter === null ? "active" : ""}`}
                onClick={() => setTopicFilter(null)}
              >
                all
              </button>
              {topics.map((topic) => (
                <button
                  key={topic}
                  className={`nf-pill ${topicFilter === topic ? "active" : ""}`}
                  onClick={() => setTopicFilter(topic)}
                >
                  {topic}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <p className="nf-muted">Loading catalog...</p>
        ) : (
          <ul className="nf-problem-list">
            {visibleProblems.map((problem) => (
              <li key={problem.id}>
                <button
                  className={`nf-problem-item ${
                    problem.id === selectedId ? "active" : ""
                  }`}
                  onClick={() => selectProblem(problem)}
                  disabled={running}
                >
                  <div className="nf-problem-top">
                    <span className="nf-problem-title">{problem.title}</span>
                    <span
                      className={`nf-badge ${
                        problem.completed ? "done" : problem.attempts > 0 ? "wip" : ""
                      }`}
                    >
                      {problem.completed
                        ? "✓"
                        : problem.attempts > 0
                          ? `${problem.best_score_percent}%`
                          : "—"}
                    </span>
                  </div>
                  <div className="nf-problem-meta">
                    {problem.test_count} tests · {problem.attempts} runs
                  </div>
                  <div className="nf-tags">
                    <span className="nf-tag">{problem.topic}</span>
                    <span className={`nf-tag nf-tag-${problem.difficulty}`}>
                      {problem.difficulty}
                    </span>
                  </div>
                </button>
              </li>
            ))}
            {visibleProblems.length === 0 && (
              <li className="nf-muted nf-empty">No problems match these filters.</li>
            )}
          </ul>
        )}
      </aside>

      <main className="nf-main">
        {!selected ? (
          <p className="nf-muted">
            {error ? `Failed to load problems: ${error}` : "Select a problem to begin."}
          </p>
        ) : (
          <>
            <header className="nf-header">
              <div>
                <h2>{selected.title}</h2>
                <p className="nf-prompt">{renderPrompt(selected.prompt)}</p>
                {selected.hint && (
                  <button
                    className="nf-hint-toggle"
                    onClick={() => setHintOpen((open) => !open)}
                    aria-expanded={hintOpen}
                  >
                    {hintOpen ? "Hide hint" : "Show hint"}
                  </button>
                )}
                {hintOpen && selected.hint && <p className="nf-hint">{selected.hint}</p>}
              </div>
              <div className="nf-actions">
                <button
                  className="nf-reset"
                  onClick={resetStarter}
                  disabled={running || source === selected.starter_code}
                  title="Restore this problem's starter code"
                >
                  Reset starter
                </button>
                <button
                  className="nf-run"
                  onClick={() => void handleRun()}
                  disabled={running}
                  title="Run tests (Ctrl+Enter)"
                >
                  {running ? "Running..." : `Run (${selected.test_count} tests)`}
                </button>
              </div>
            </header>

            <section className="nf-editor">
              <label>
                <span>
                  Python Source ({selected.id}) · <kbd>Tab</kbd> = 4 spaces ·{" "}
                  <kbd>Ctrl+Enter</kbd> to run
                </span>
                <div className="nf-editor-box">
                  <div className="nf-gutter" ref={gutterRef} aria-hidden="true">
                    {lineNumbers.map((line) => (
                      <div key={line} className="nf-gutter-line">
                        {line}
                      </div>
                    ))}
                  </div>
                  <textarea
                    className="nf-editor-textarea"
                    ref={editorRef}
                    value={source}
                    onChange={(e) => updateSource(e.target.value)}
                    onKeyDown={handleEditorKeyDown}
                    onScroll={handleEditorScroll}
                    spellCheck={false}
                    rows={14}
                  />
                </div>
              </label>
            </section>

            <section className="nf-scratchpad">
              <div className="nf-scratch-head">
                <button
                  className="nf-hint-toggle"
                  onClick={() => setScratchpadOpen((open) => !open)}
                  aria-expanded={scratchpadOpen}
                >
                  {scratchpadOpen ? "Hide scratchpad" : "Scratchpad · custom stdin"}
                </button>
                <span className="nf-muted nf-scratch-note">
                  Scratch runs are not counted as attempts.
                </span>
              </div>
              {scratchpadOpen && (
                <div className="nf-scratch-body">
                  <label>
                    <span>Custom stdin</span>
                    <textarea
                      className="nf-scratch-input"
                      value={customStdin}
                      placeholder="Lines fed to the program's stdin"
                      onChange={(event) => setCustomStdin(event.target.value)}
                      onKeyDown={(event) => {
                        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                          event.preventDefault();
                          void handleRunCustom();
                        }
                      }}
                      rows={3}
                      spellCheck={false}
                    />
                  </label>
                  <div className="nf-scratch-actions">
                    <button
                      className="nf-run"
                      onClick={() => void handleRunCustom()}
                      disabled={customRunning}
                      title="Run with custom stdin (Ctrl+Enter)"
                    >
                      {customRunning ? "Running..." : "Run custom"}
                    </button>
                  </div>
                  {customError && (
                    <div className="nf-error">
                      <strong>Error:</strong> {customError}
                    </div>
                  )}
                  {customResult && (
                    <div
                      className={`nf-scratch-result ${
                        customResult.passed ? "pass" : "fail"
                      }`}
                    >
                      <div className="nf-stats">
                        <span>
                          <strong>{customResult.passed ? "OK" : "ERROR"}</strong>
                        </span>
                        <span>Exit: {customResult.exit_code ?? "killed"}</span>
                        <span>Time: {customResult.duration_ms}ms</span>
                      </div>
                      <div className="nf-io-grid">
                        <div className="nf-io">
                          <div className="nf-io-label">stdout</div>
                          <pre>{customResult.actual_stdout || "(empty)"}</pre>
                        </div>
                        <div className="nf-io">
                          <div className="nf-io-label">stderr</div>
                          <pre>{customResult.stderr || "(empty)"}</pre>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {error && (
              <section className="nf-error">
                <strong>Error:</strong> {error}
              </section>
            )}

            {outcome && (
              <section className={`nf-result ${outcome.passed ? "pass" : "fail"}`}>
                <div className="nf-stats">
                  <span>
                    <strong>{outcome.passed ? "PASS" : "FAIL"}</strong> (
                    {outcome.passed_count}/{outcome.total_count})
                  </span>
                  <span>Score: {outcome.score_percent}%</span>
                  <span>Best: {outcome.best_score_percent}%</span>
                  <span>Attempts: {outcome.attempts}</span>
                  <span>Completed: {outcome.completed ? "Yes" : "No"}</span>
                </div>

                {outcome.results.map((tc) => (
                  <div key={tc.test_id} className="nf-case">
                    <div className="nf-case-head">
                      <span>
                        {tc.passed ? "✓" : "✗"} {tc.test_id}
                      </span>
                      <span>
                        {tc.status} · exit {tc.exit_code ?? "killed"} · {tc.duration_ms}ms
                      </span>
                    </div>
                    {tc.hidden ? (
                      <span className="nf-hidden-badge">Hidden test case</span>
                    ) : tc.passed ? (
                      <pre>{tc.actual_stdout || "(empty stdout)"}</pre>
                    ) : (
                      <div className="nf-io-grid">
                        <div className="nf-io">
                          <div className="nf-io-label">stdin</div>
                          <pre>{tc.stdin || "(empty)"}</pre>
                        </div>
                        <div className="nf-io">
                          <div className="nf-io-label">expected</div>
                          <pre>{tc.expected_stdout || "(empty)"}</pre>
                        </div>
                        <div className="nf-io">
                          <div className="nf-io-label">actual</div>
                          <pre>{tc.actual_stdout || "(empty)"}</pre>
                        </div>
                      </div>
                    )}
                    {!tc.hidden && tc.stderr && <pre className="nf-stderr">{tc.stderr}</pre>}
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
