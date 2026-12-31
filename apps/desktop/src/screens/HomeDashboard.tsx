import type { ProblemSummaryDto, ScreenId } from "../types";

interface HomeDashboardProps {
  problems: ProblemSummaryDto[];
  error: string | null;
  lastProblemId: string | null;
  pythonHealthy: boolean | null;
  aiEndpoint: string;
  onContinue: () => void;
  onOpenScreen: (id: ScreenId) => void;
}

/** P0 overview: continue coding, solved progress, quick actions, health. */
export default function HomeDashboard({
  problems,
  error,
  lastProblemId,
  pythonHealthy,
  aiEndpoint,
  onContinue,
  onOpenScreen,
}: HomeDashboardProps) {
  const total = problems.length;
  const solved = problems.filter((problem) => problem.completed).length;
  const percent = total === 0 ? 0 : Math.round((solved * 100) / total);
  const lastProblem =
    problems.find((problem) => problem.id === lastProblemId) ?? problems[0] ?? null;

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
            <span
              className={`nf-status-dot ${
                pythonHealthy === null ? "" : pythonHealthy ? "ok" : "warn"
              }`}
            />
            {pythonHealthy === null
              ? "Checking..."
              : pythonHealthy
                ? "Healthy"
                : "Unavailable"}
          </p>
          <p className="nf-muted nf-home-note">
            Probed with `python3 --version` in System Diagnostics.
          </p>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">AI connection</h2>
          <p className="nf-health">
            <span className="nf-status-dot" />
            Not configured
          </p>
          <p className="nf-muted nf-home-note">Endpoint: {aiEndpoint}</p>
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
