import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";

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

export default function App() {
  const [problemId, setProblemId] = useState("warmup-hello");
  const [source, setSource] = useState(
    'name = input().strip()\nprint(f"Hello, {name}!")\n',
  );
  const [stdin, setStdin] = useState("NexForge\n");
  const [expectedStdout, setExpectedStdout] = useState("Hello, NexForge!\n");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SubmissionResponse | null>(null);

  async function handleRun() {
    setRunning(true);
    setError(null);
    try {
      const response = await invoke<SubmissionResponse>("run_python_submission", {
        problemId,
        source,
        stdin,
        expectedStdout,
      });
      setOutcome(response);
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
      setOutcome(null);
    } finally {
      setRunning(false);
    }
  }

  return (
    <main className="nf-shell">
      <header className="nf-header">
        <h1>NexForge</h1>
        <label className="nf-problem">
          Problem ID
          <input
            type="text"
            value={problemId}
            onChange={(e) => setProblemId(e.target.value)}
            disabled={running}
          />
        </label>
        <button className="nf-run" onClick={handleRun} disabled={running}>
          {running ? "Running..." : "Run Python"}
        </button>
      </header>

      <section className="nf-editor">
        <label>
          Python Source
          <textarea
            value={source}
            onChange={(e) => setSource(e.target.value)}
            spellCheck={false}
            rows={12}
          />
        </label>
      </section>

      <section className="nf-io">
        <label>
          stdin
          <textarea
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            spellCheck={false}
            rows={4}
          />
        </label>
        <label>
          Expected stdout
          <textarea
            value={expectedStdout}
            onChange={(e) => setExpectedStdout(e.target.value)}
            spellCheck={false}
            rows={4}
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
                <span>{tc.test_id}</span>
                <span>
                  {tc.status} · exit {tc.exit_code ?? "killed"} · {tc.duration_ms}ms
                </span>
              </div>
              <pre>{tc.actual_stdout || "(empty stdout)"}</pre>
              {tc.stderr && (
                <pre className="nf-stderr">{tc.stderr}</pre>
              )}
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
