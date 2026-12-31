import type { ProblemSummaryDto, ScreenId } from "../types";

interface HomeDashboardProps {
  problems: ProblemSummaryDto[];
  loading: boolean;
  error: string | null;
  lastProblemId: string | null;
  onContinue: () => void;
  onOpenScreen: (id: ScreenId) => void;
}

/** P0 overview: continue coding, solved progress, quick actions, health. */
export default function HomeDashboard({
  problems,
  loading,
  error,
  lastProblemId,
  onContinue,
  onOpenScreen,
}: HomeDashboardProps) {
  const total = problems.length;
  const solved = problems.filter((problem) => problem.completed).length;
  const percent = total === 0 ? 0 : Math.round((solved * 100) / total);
  const lastProblem =
    problems.find((problem) => problem.id === lastProblemId) ?? problems[0] ?? null;
  // The catalog is served by the local engine, so a clean load implies the
  // Python runtime path is wired up. A dedicated probe lands with diagnostics.
  const runtimeHealthy = !loading && error === null && total > 0;

  return (
    <div className="nf-home">
      <header className="nf-home-hero">
        <div>
          <h1>Welcome back</h1>
          <p className="nf-muted">
            Local-first Python practice. Nothing leaves this machine.
          </p>
        </div>
        <button className="nf-topbar-run" onClick={onContinue} disabled={!lastProblem}>
          {lastProblem ? `Continue coding · ${lastProblem.title}` : "Continue coding"}
        </button>
      </header>

      <div className="nf-home-grid">
        <section className="nf-card">
          <h2 className="nf-card-title">Solved</h2>
          <p className="nf-home-metric">
            {solved} <span className="nf-muted">/ {total}</span>
          </p>
          <div
            className="nf-progress"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="nf-progress-fill" style={{ width: `${percent}%` }} />
          </div>
          <p className="nf-muted nf-home-note">{percent}% of the catalog complete</p>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Quick actions</h2>
          <div className="nf-quick-actions">
            <button className="nf-topbar-btn" onClick={() => onOpenScreen("practice")}>
              Practice Lab
            </button>
            <button className="nf-topbar-btn" onClick={() => onOpenScreen("academy")}>
              Academy
            </button>
            <button className="nf-topbar-btn" onClick={() => onOpenScreen("mentor")}>
              AI Mentor
            </button>
            <button className="nf-topbar-btn" onClick={() => onOpenScreen("observatory")}>
              Observatory
            </button>
          </div>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Python runtime</h2>
          <p className="nf-health">
            <span className={`nf-status-dot ${runtimeHealthy ? "ok" : "warn"}`} />
            {loading ? "Checking..." : runtimeHealthy ? "Healthy" : "Unknown"}
          </p>
          <p className="nf-muted nf-home-note">
            Derived from the local problem catalog load.
          </p>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">AI connection</h2>
          <p className="nf-health">
            <span className="nf-status-dot" />
            Not configured
          </p>
          <p className="nf-muted nf-home-note">
            Ollama / OpenAI-compatible adapters land in a later milestone.
          </p>
        </section>
      </div>

      {error && (
        <div className="nf-error">
          <strong>Error:</strong> {error}
        </div>
      )}
    </div>
  );
}
