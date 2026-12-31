import type { DiagnosticsDto } from "../types";

interface SystemDiagnosticsProps {
  diagnostics: DiagnosticsDto | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  aiEndpoint: string;
}

/** Formats a byte count into a compact human-readable size. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

/** P0 health view for the local runtime, storage, catalog, and AI wiring. */
export default function SystemDiagnostics({
  diagnostics,
  loading,
  error,
  onRefresh,
  aiEndpoint,
}: SystemDiagnosticsProps) {
  const pythonHealthy = diagnostics?.python_healthy ?? false;
  const storageExists = diagnostics?.storage_exists ?? false;
  const catalogCount = diagnostics?.catalog_count ?? 0;

  return (
    <div className="nf-diagnostics">
      <header className="nf-diag-head">
        <div>
          <h1>System Diagnostics</h1>
          <p className="nf-muted">
            Local health checks for the runtime, storage, and problem catalog.
          </p>
        </div>
        <button className="nf-topbar-btn" onClick={onRefresh} disabled={loading}>
          {loading ? "Checking..." : "Re-check"}
        </button>
      </header>

      {error && (
        <div className="nf-error">
          <strong>Error:</strong> {error}
        </div>
      )}

      <div className="nf-diag-grid">
        <section className="nf-card">
          <h2 className="nf-card-title">Python Runtime</h2>
          <p className="nf-health">
            <span
              className={`nf-status-dot ${
                loading ? "" : pythonHealthy ? "ok" : "warn"
              }`}
            />
            {loading ? "Checking..." : pythonHealthy ? "Healthy" : "Unavailable"}
          </p>
          <dl className="nf-diag-list">
            <div className="nf-diag-row">
              <dt>Version</dt>
              <dd className="nf-mono">{diagnostics?.python_version ?? "—"}</dd>
            </div>
            <div className="nf-diag-row">
              <dt>Binary</dt>
              <dd className="nf-mono">{diagnostics?.python_binary ?? "—"}</dd>
            </div>
          </dl>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Storage</h2>
          <p className="nf-health">
            <span
              className={`nf-status-dot ${
                loading ? "" : storageExists ? "ok" : "warn"
              }`}
            />
            {loading ? "Checking..." : storageExists ? "Present" : "Not created yet"}
          </p>
          <dl className="nf-diag-list">
            <div className="nf-diag-row">
              <dt>SQLite path</dt>
              <dd className="nf-mono">{diagnostics?.storage_path ?? "—"}</dd>
            </div>
            <div className="nf-diag-row">
              <dt>Size</dt>
              <dd className="nf-mono">
                {diagnostics ? formatBytes(diagnostics.storage_size_bytes) : "—"}
              </dd>
            </div>
          </dl>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Problem Catalog</h2>
          <p className="nf-health">
            <span
              className={`nf-status-dot ${
                loading ? "" : catalogCount > 0 ? "ok" : "warn"
              }`}
            />
            {loading ? "Checking..." : `${catalogCount} problems loaded`}
          </p>
          <dl className="nf-diag-list">
            <div className="nf-diag-row">
              <dt>External dir</dt>
              <dd className="nf-mono">{diagnostics?.external_problems_dir ?? "—"}</dd>
            </div>
            <div className="nf-diag-row">
              <dt>Directory</dt>
              <dd>
                {loading
                  ? "Checking..."
                  : diagnostics?.external_problems_dir_exists
                    ? "Present"
                    : "Not created yet"}
              </dd>
            </div>
          </dl>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">AI Connection</h2>
          <p className="nf-health">
            <span className="nf-status-dot" />
            Not configured
          </p>
          <dl className="nf-diag-list">
            <div className="nf-diag-row">
              <dt>Endpoint</dt>
              <dd className="nf-mono">{aiEndpoint}</dd>
            </div>
            <div className="nf-diag-row">
              <dt>Status</dt>
              <dd>Adapters land in M6</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
