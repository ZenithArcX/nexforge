import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ACADEMY_CHAPTERS } from "../academyData";
import type { ProblemSummaryDto, TestCaseResultDto } from "../types";

/** localStorage buckets written by the other screens. */
const ARENA_DONE_KEY = "nexforge_arena_done_v1";
const ASSESSMENTS_KEY = "nexforge_assessments_v1";
const EPUB_LOCATION_KEY = "nexforge_epub_location_v1";
const ACADEMY_DONE_KEY = "nexforge_academy_done_v1";

/** Mirrors `ARENA_CHALLENGES` in `EngineeringArena.tsx`. */
const ARENA_TOTAL_CHALLENGES = 5;

/** Newest runs drawn in the score chart. */
const MAX_SCORE_BARS = 8;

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

/** Parses one localStorage bucket, tolerating missing or damaged payloads. */
function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/** Counts squashed Bug Hunter incidents, capped at the known challenge total. */
function loadArenaCleared(): number {
  const parsed = readJson(ARENA_DONE_KEY);
  if (!Array.isArray(parsed)) return 0;
  const ids = new Set(parsed.filter((entry): entry is string => typeof entry === "string"));
  return Math.min(ids.size, ARENA_TOTAL_CHALLENGES);
}

/** Counts completed Academy chapters that still exist in the textbook. */
function loadAcademyDone(): number {
  const record = asRecord(readJson(ACADEMY_DONE_KEY));
  if (!record) return 0;
  const known = new Set(ACADEMY_CHAPTERS.map((chapter) => chapter.id));
  let count = 0;
  for (const [id, value] of Object.entries(record)) {
    if (value === true && known.has(id)) count += 1;
  }
  return count;
}

/** One finished assessment run, reduced to what the dashboard plots. */
interface ScoreSample {
  id: string;
  label: string;
  score: number;
  finishedAt: number;
}

/** Reads finished assessment runs, dropping entries without a usable score. */
function loadAssessmentScores(): ScoreSample[] {
  const parsed = readJson(ASSESSMENTS_KEY);
  if (!Array.isArray(parsed)) return [];

  const samples: ScoreSample[] = [];
  for (const entry of parsed) {
    const record = asRecord(entry);
    if (!record) continue;
    const score = record.totalScorePercent;
    if (typeof score !== "number" || !Number.isFinite(score)) continue;
    const finishedAt = record.finishedAt;
    samples.push({
      id: readString(record, "id", `run-${samples.length}`),
      label: readString(record, "presetLabel", "Assessment"),
      score: Math.max(0, Math.min(100, Math.round(score))),
      finishedAt: typeof finishedAt === "number" ? finishedAt : 0,
    });
  }
  return samples;
}

/** Reading positions remembered by the EPUB reader. */
interface EpubProgress {
  books: number;
  lastCategory: string | null;
}

/** Counts books with a saved reading position and reports the active one. */
function loadEpubProgress(): EpubProgress {
  const record = asRecord(readJson(EPUB_LOCATION_KEY));
  if (!record) return { books: 0, lastCategory: null };
  const books = asRecord(record.books) ?? {};
  const lastCategory = readString(record, "lastCategory");
  return {
    books: Object.keys(books).length,
    lastCategory: lastCategory === "" ? null : lastCategory,
  };
}

/** Formats a millisecond measurement for labels and stat rows. */
function formatMs(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return value >= 10 ? `${Math.round(value)} ms` : `${value.toFixed(1)} ms`;
}

/** One bar in an inline SVG chart. */
interface BarDatum {
  label: string;
  value: number;
  display: string;
  title: string;
}

const CHART_WIDTH = 320;
const CHART_HEIGHT = 150;
const CHART_PAD_TOP = 20;
const CHART_PAD_BOTTOM = 28;
const CHART_PAD_X = 10;

/**
 * Dependency-free bar chart.
 *
 * Colours come from inline `style` (not presentation attributes) so the
 * `--nf-*` custom properties resolve in both themes.
 */
function BarChart({ data, ariaLabel }: { data: BarDatum[]; ariaLabel: string }) {
  const peak = Math.max(1, ...data.map((datum) => datum.value));
  const plotHeight = CHART_HEIGHT - CHART_PAD_TOP - CHART_PAD_BOTTOM;
  const slot = (CHART_WIDTH - CHART_PAD_X * 2) / Math.max(1, data.length);
  const barWidth = Math.min(36, slot * 0.62);
  const baseline = CHART_HEIGHT - CHART_PAD_BOTTOM;

  return (
    <svg
      viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
      role="img"
      aria-label={ariaLabel}
      style={{ display: "block", width: "100%", height: "auto" }}
    >
      <line
        x1={CHART_PAD_X}
        y1={baseline}
        x2={CHART_WIDTH - CHART_PAD_X}
        y2={baseline}
        style={{ stroke: "var(--nf-border-muted)", strokeWidth: 1 }}
      />
      {data.map((datum, index) => {
        const height = Math.max(2, (datum.value / peak) * plotHeight);
        const x = CHART_PAD_X + slot * index + (slot - barWidth) / 2;
        const y = baseline - height;
        return (
          <g key={`${datum.label}-${index}`}>
            <title>{datum.title}</title>
            <rect
              x={x}
              y={y}
              width={barWidth}
              height={height}
              rx={3}
              style={{ fill: "var(--nf-accent-green)" }}
            />
            <text
              x={x + barWidth / 2}
              y={y - 6}
              textAnchor="middle"
              style={{ fill: "var(--nf-text-muted)", fontSize: 9 }}
            >
              {datum.display}
            </text>
            <text
              x={x + barWidth / 2}
              y={baseline + 14}
              textAnchor="middle"
              style={{ fill: "var(--nf-text-dim)", fontSize: 9 }}
            >
              {datum.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** One module's completion bar. */
interface ModuleProgress {
  id: string;
  label: string;
  value: number;
  max: number;
  caption: string;
}

/** Result of one micro-benchmark run. */
interface BenchmarkSample {
  loopMs: number;
  compMs: number;
  wallMs: number;
  stdout: string;
}

/**
 * Tiny list-comprehension vs loop benchmark.
 *
 * Prints human-readable timings plus one machine-readable `RESULT` line so the
 * dashboard can plot the measured numbers without guessing at the prose.
 */
const BENCHMARK_SOURCE = `import time

N = 150_000

start = time.perf_counter()
loop_values = []
for value in range(N):
    loop_values.append(value * value)
loop_ms = (time.perf_counter() - start) * 1000.0

start = time.perf_counter()
comp_values = [value * value for value in range(N)]
comp_ms = (time.perf_counter() - start) * 1000.0

assert loop_values == comp_values, "the two strategies disagree"

print(f"loop          {loop_ms:8.2f} ms")
print(f"comprehension {comp_ms:8.2f} ms")
print(f"speedup       {loop_ms / comp_ms:8.2f}x")
print(f"RESULT loop_ms={loop_ms:.3f} comp_ms={comp_ms:.3f}")
`;

const BENCHMARK_RESULT_PATTERN = /RESULT loop_ms=([\d.]+) comp_ms=([\d.]+)/;

/** Local-only telemetry dashboard: progress, scores, and a runtime benchmark. */
export default function Observatory() {
  const [problems, setProblems] = useState<ProblemSummaryDto[]>([]);
  const [problemsLoading, setProblemsLoading] = useState(true);
  const [problemsError, setProblemsError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [arenaCleared, setArenaCleared] = useState(loadArenaCleared);
  const [academyDone, setAcademyDone] = useState(loadAcademyDone);
  const [scores, setScores] = useState<ScoreSample[]>(loadAssessmentScores);
  const [epub, setEpub] = useState<EpubProgress>(loadEpubProgress);
  const [benchmark, setBenchmark] = useState<BenchmarkSample | null>(null);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);
  const [benchmarking, setBenchmarking] = useState(false);

  useEffect(() => {
    let active = true;
    setProblemsLoading(true);
    setProblemsError(null);
    invoke<ProblemSummaryDto[]>("list_problems")
      .then((list) => {
        if (active) setProblems(list);
      })
      .catch((error) => {
        if (active) setProblemsError(typeof error === "string" ? error : String(error));
      })
      .finally(() => {
        if (active) setProblemsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadToken]);

  /** Re-reads every localStorage bucket the other screens write. */
  const refreshStorage = useCallback(() => {
    setArenaCleared(loadArenaCleared());
    setAcademyDone(loadAcademyDone());
    setScores(loadAssessmentScores());
    setEpub(loadEpubProgress());
  }, []);

  function refresh() {
    refreshStorage();
    setReloadToken((token) => token + 1);
  }

  const attempted = problems.filter((problem) => problem.attempts > 0).length;
  const solved = problems.filter((problem) => problem.completed).length;
  const bestScore = scores.reduce((best, sample) => Math.max(best, sample.score), 0);

  const scoreBars = useMemo<BarDatum[]>(() => {
    const recent = [...scores]
      .sort((left, right) => left.finishedAt - right.finishedAt)
      .slice(-MAX_SCORE_BARS);
    return recent.map((sample, index) => ({
      label: String(index + 1),
      value: sample.score,
      display: `${sample.score}%`,
      title: `${sample.label} · ${sample.score}% · ${new Date(sample.finishedAt).toLocaleString()}`,
    }));
  }, [scores]);

  const benchmarkBars = useMemo<BarDatum[]>(() => {
    if (!benchmark) return [];
    return [
      {
        label: "loop",
        value: benchmark.loopMs,
        display: formatMs(benchmark.loopMs),
        title: `for-loop append: ${formatMs(benchmark.loopMs)}`,
      },
      {
        label: "comp",
        value: benchmark.compMs,
        display: formatMs(benchmark.compMs),
        title: `list comprehension: ${formatMs(benchmark.compMs)}`,
      },
    ];
  }, [benchmark]);

  const modules = useMemo<ModuleProgress[]>(() => {
    const chapterTotal = ACADEMY_CHAPTERS.length;
    return [
      {
        id: "academy",
        label: "Academy",
        value: academyDone,
        max: chapterTotal,
        caption: `${academyDone} / ${chapterTotal} chapters read`,
      },
      {
        id: "practice",
        label: "Practice Lab",
        value: solved,
        max: problems.length,
        caption: `${solved} / ${problems.length} problems solved`,
      },
      {
        id: "arena",
        label: "Engineering Arena",
        value: arenaCleared,
        max: ARENA_TOTAL_CHALLENGES,
        caption: `${arenaCleared} / ${ARENA_TOTAL_CHALLENGES} incidents squashed`,
      },
      {
        id: "assessments",
        label: "MNC Assessments",
        value: bestScore,
        max: 100,
        caption:
          scores.length === 0
            ? "No papers finished yet"
            : `${scores.length} paper${scores.length === 1 ? "" : "s"} finished · best ${bestScore}%`,
      },
    ];
  }, [academyDone, arenaCleared, bestScore, problems.length, scores.length, solved]);

  async function runBenchmark() {
    if (benchmarking) return;
    setBenchmarking(true);
    setBenchmarkError(null);
    try {
      const dto = await invoke<TestCaseResultDto>("run_custom_stdin", {
        source: BENCHMARK_SOURCE,
        stdin: "",
      });
      const match = BENCHMARK_RESULT_PATTERN.exec(dto.actual_stdout);
      if (!match) {
        setBenchmark(null);
        setBenchmarkError(
          dto.stderr.trim() !== ""
            ? dto.stderr.trim()
            : "The benchmark finished without reporting timings.",
        );
        return;
      }
      setBenchmark({
        loopMs: Number(match[1]),
        compMs: Number(match[2]),
        wallMs: dto.duration_ms,
        stdout: dto.actual_stdout.trimEnd(),
      });
    } catch (error) {
      setBenchmark(null);
      setBenchmarkError(typeof error === "string" ? error : String(error));
    } finally {
      setBenchmarking(false);
    }
  }

  return (
    <div className="nf-home">
      <header className="nf-home-hero">
        <div>
          <h1>Observatory</h1>
          <p className="nf-muted nf-home-note">
            Local telemetry only — every number below is read from this machine.
          </p>
        </div>
        <button className="nf-topbar-btn" onClick={refresh} disabled={problemsLoading}>
          {problemsLoading ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      {problemsError && (
        <div className="nf-error">
          <strong>Catalog error:</strong> {problemsError}
        </div>
      )}

      <div className="nf-home-grid">
        <article className="nf-card">
          <h2 className="nf-card-title">Problems</h2>
          <p className="nf-home-metric">
            {solved} <span className="nf-muted">/ {attempted}</span>
          </p>
          <p className="nf-muted nf-home-note">solved / attempted</p>
        </article>

        <article className="nf-card">
          <h2 className="nf-card-title">Bug Hunter Cleared</h2>
          <p className="nf-home-metric">
            {arenaCleared} <span className="nf-muted">/ {ARENA_TOTAL_CHALLENGES}</span>
          </p>
          <p className="nf-muted nf-home-note">incidents squashed</p>
        </article>

        <article className="nf-card">
          <h2 className="nf-card-title">Assessments Completed</h2>
          <p className="nf-home-metric">{scores.length}</p>
          <p className="nf-muted nf-home-note">
            {scores.length === 0 ? "No papers finished yet" : `best score ${bestScore}%`}
          </p>
        </article>

        <article className="nf-card">
          <h2 className="nf-card-title">Active EPUB Progress</h2>
          <p className="nf-home-metric">{epub.books}</p>
          <p className="nf-muted nf-home-note">
            {epub.lastCategory === null
              ? "No book opened yet"
              : `last book · ${epub.lastCategory}`}
          </p>
        </article>
      </div>

      <div className="nf-home-grid">
        <article className="nf-card">
          <h2 className="nf-card-title">Recent assessment scores</h2>
          {scoreBars.length === 0 ? (
            <p className="nf-muted nf-home-note">
              Finish an MNC Assessment to plot its score here.
            </p>
          ) : (
            <>
              <BarChart
                data={scoreBars}
                ariaLabel="Recent assessment scores, oldest to newest"
              />
              <p className="nf-muted nf-home-note">
                Last {scoreBars.length} run{scoreBars.length === 1 ? "" : "s"}, oldest → newest.
              </p>
            </>
          )}
        </article>

        <article className="nf-card">
          <h2 className="nf-card-title">Module progress</h2>
          {modules.map((module) => {
            const percent =
              module.max === 0 ? 0 : Math.round((module.value / module.max) * 100);
            return (
              <div key={module.id} className="nf-progress-block">
                <div className="nf-progress-head">
                  <span className="nf-solved">{module.label}</span>
                  <span className="nf-progress-pct">{percent}%</span>
                </div>
                <div
                  className="nf-progress"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, module.max)}
                  aria-valuenow={module.value}
                  aria-label={module.label}
                >
                  <div className="nf-progress-fill" style={{ width: `${percent}%` }} />
                </div>
                <p className="nf-muted nf-home-note">{module.caption}</p>
              </div>
            );
          })}
        </article>
      </div>

      <article className="nf-card">
        <h2 className="nf-card-title">Python runtime benchmark</h2>
        <p className="nf-muted nf-home-note">
          Times a 150k-iteration <code className="nf-inline-code">for</code> loop against the
          same work as a list comprehension, then prints the measured wall clock.
        </p>
        <div className="nf-quick-actions">
          <button
            className="nf-topbar-run"
            onClick={() => void runBenchmark()}
            disabled={benchmarking}
          >
            {benchmarking ? "Measuring…" : "Run Micro-Benchmark"}
          </button>
          {benchmark && <span className="nf-tag">Measured locally</span>}
        </div>

        {benchmarkError && (
          <div className="nf-error">
            <strong>Benchmark error:</strong> {benchmarkError}
          </div>
        )}

        {benchmark && (
          <>
            <BarChart
              data={benchmarkBars}
              ariaLabel="Loop versus comprehension runtime in milliseconds"
            />
            <div className="nf-stats">
              <span>
                <strong>loop</strong> {formatMs(benchmark.loopMs)}
              </span>
              <span>
                <strong>comprehension</strong> {formatMs(benchmark.compMs)}
              </span>
              <span>process wall clock: {benchmark.wallMs} ms</span>
            </div>
            <div>
              <div className="nf-io-label">measured stdout</div>
              <pre className="nf-academy-expected">{benchmark.stdout}</pre>
            </div>
          </>
        )}
      </article>
    </div>
  );
}
