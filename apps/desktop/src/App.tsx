import { useEffect, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";

interface ProblemSummaryDto {
  id: string;
  title: string;
  prompt: string;
  starter_code: string;
  test_count: number;
  attempts: number;
  best_score_percent: number;
  completed: boolean;
}

interface TestCaseResultDto {
  test_id: string;
  passed: boolean;
  status: string;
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

export default function App() {
  const [problems, setProblems] = useState<ProblemSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SubmissionResponse | null>(null);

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

  const selected = problems.find((p) => p.id === selectedId) ?? null;
  const source = selected ? (drafts[selected.id] ?? selected.starter_code) : "";

  function selectProblem(problem: ProblemSummaryDto) {
    setSelectedId(problem.id);
    setOutcome(null);
    setError(null);
  }

  function updateSource(value: string) {
    if (!selected) return;
    setDrafts((prev) => ({ ...prev, [selected.id]: value }));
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

  function handleEditorKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void handleRun();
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

  return (
    <div className="nf-layout">
      <aside className="nf-sidebar">
        <div className="nf-brand">
          <h1>NexForge</h1>
          <span className="nf-subtitle">Local Python Lab</span>
        </div>

        {loading ? (
          <p className="nf-muted">Loading catalog...</p>
        ) : (
          <ul className="nf-problem-list">
            {problems.map((problem) => (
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
                </button>
              </li>
            ))}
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
              </div>
              <button
                className="nf-run"
                onClick={() => void handleRun()}
                disabled={running}
                title="Run tests (Ctrl+Enter)"
              >
                {running ? "Running..." : `Run (${selected.test_count} tests)`}
              </button>
            </header>

            <section className="nf-editor">
              <label>
                <span>
                  Python Source ({selected.id}) · <kbd>Tab</kbd> = 4 spaces ·{" "}
                  <kbd>Ctrl+Enter</kbd> to run
                </span>
                <textarea
                  value={source}
                  onChange={(e) => updateSource(e.target.value)}
                  onKeyDown={handleEditorKeyDown}
                  spellCheck={false}
                  rows={14}
                />
              </label>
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
                    <pre>{tc.actual_stdout || "(empty stdout)"}</pre>
                    {tc.stderr && <pre className="nf-stderr">{tc.stderr}</pre>}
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
