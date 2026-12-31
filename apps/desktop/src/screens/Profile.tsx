import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ProblemSummaryDto } from "../types";
import { ACTIVITY_UPDATED_EVENT, loadActivity } from "../utils/activity";

const PROFILE_STORAGE_KEY = "nexforge_profile_v1";
const ACTIVITY_LOG_STORAGE_KEY = "nexforge_activity_log_v1";
const HEATMAP_WEEKS = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

const ACTIVITY_SOURCE_KEYS = [
  "nexforge_assessments_v1",
  "nexforge_arena_done_v1",
  "nexforge_revision_v1",
  "nexforge_devtools_v1",
  "nexforge_projects_v1",
] as const;

const ASSESSMENT_SCORE_KEYS = [
  "score",
  "rating",
  "percent",
  "percentage",
  "best_score_percent",
  "bestScorePercent",
  "total_score",
  "points",
  "value",
] as const;

const ASSESSMENT_DATE_KEYS = [
  "completedAt",
  "completed_at",
  "updatedAt",
  "updated_at",
  "timestamp",
  "date",
  "createdAt",
  "created_at",
] as const;

const DEFAULT_PROFILE: ProfileState = {
  displayName: "NexForge Learner",
  handle: "@learner",
  goal: "Ship one project this month",
  dailyTargetMinutes: 45,
};

type Difficulty = "easy" | "medium" | "hard";

interface ProfileState {
  displayName: string;
  handle: string;
  goal: string;
  dailyTargetMinutes: number;
}

interface AssessmentPoint {
  value: number;
  date: Date | null;
  label: string;
}

interface ModuleStat {
  label: string;
  tone: string;
  done: number;
}

interface HeatCell {
  key: string;
  date: Date;
  count: number;
  level: number;
  future: boolean;
}

interface StreakSummary {
  activeDays: number;
  current: number;
  longest: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDayKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function parseDateValue(value: unknown): Date | null {
  if (typeof value === "number") {
    if (Number.isFinite(value) && value > 1e11 && value < 1e14) {
      return new Date(value);
    }
    return null;
  }
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  }
  if (!/^\d{4}-\d{2}-\d{2}[T ]/.test(trimmed)) return null;

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function incrementDay(counts: Map<string, number>, date: Date, amount = 1) {
  const key = dayKey(date);
  counts.set(key, (counts.get(key) ?? 0) + amount);
}

function collectTimestamps(value: unknown, counts: Map<string, number>, depth = 0) {
  if (value === null || value === undefined || depth > 10) return;

  if (typeof value === "string" || typeof value === "number") {
    const parsed = parseDateValue(value);
    // Due dates and schedules point forward; a plan is not a completed activity.
    if (parsed && parsed.getTime() <= Date.now()) incrementDay(counts, parsed);
    return;
  }

  if (Array.isArray(value)) {
    for (const entry of value) collectTimestamps(entry, counts, depth + 1);
    return;
  }

  if (isObject(value)) {
    for (const entry of Object.values(value)) {
      collectTimestamps(entry, counts, depth + 1);
    }
  }
}

function readActivityCounts(): Map<string, number> {
  const counts = new Map<string, number>();

  // Authoritative `YYYY-MM-DD -> count` map written by `utils/activity.ts`.
  for (const [key, amount] of Object.entries(loadActivity())) {
    const date = parseDayKey(key);
    if (date) incrementDay(counts, date, amount);
  }

  // Legacy shape: a bare array of timestamps stored under the same key.
  const log = readJson(ACTIVITY_LOG_STORAGE_KEY);
  if (Array.isArray(log)) {
    for (const entry of log) {
      const date = parseDateValue(entry);
      if (date) incrementDay(counts, date);
    }
  }

  for (const key of ACTIVITY_SOURCE_KEYS) {
    collectTimestamps(readJson(key), counts);
  }

  return counts;
}

function heatLevel(count: number): number {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  if (count <= 9) return 3;
  return 4;
}

function buildHeatmap(counts: Map<string, number>): HeatCell[][] {
  const today = startOfDay(new Date());
  const endWeekStart = addDays(today, -today.getDay());
  const firstWeekStart = addDays(endWeekStart, -(HEATMAP_WEEKS - 1) * 7);

  const weeks: HeatCell[][] = [];
  for (let week = 0; week < HEATMAP_WEEKS; week += 1) {
    const days: HeatCell[] = [];
    for (let day = 0; day < 7; day += 1) {
      const date = addDays(firstWeekStart, week * 7 + day);
      const key = dayKey(date);
      const count = counts.get(key) ?? 0;
      days.push({
        key,
        date,
        count,
        level: heatLevel(count),
        future: date.getTime() > today.getTime(),
      });
    }
    weeks.push(days);
  }

  return weeks;
}

function computeStreaks(counts: Map<string, number>, now: Date): StreakSummary {
  const activeKeys = Array.from(counts.entries())
    .filter(([, count]) => count > 0)
    .map(([key]) => key)
    .sort();
  const activeSet = new Set(activeKeys);

  let longest = 0;
  let run = 0;
  let previous: Date | null = null;
  for (const key of activeKeys) {
    const date = parseDayKey(key);
    if (!date) continue;

    if (previous && Math.round((date.getTime() - previous.getTime()) / DAY_MS) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    longest = Math.max(longest, run);
    previous = date;
  }

  let cursor = startOfDay(now);
  if (!activeSet.has(dayKey(cursor))) {
    cursor = addDays(cursor, -1);
  }
  let current = 0;
  while (activeSet.has(dayKey(cursor))) {
    current += 1;
    cursor = addDays(cursor, -1);
  }

  return { activeDays: activeKeys.length, current, longest };
}

function countCompleted(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (!isObject(value)) return 0;

  let count = 0;
  for (const entry of Object.values(value)) {
    if (entry === true) {
      count += 1;
    } else if (typeof entry === "number" && entry > 0) {
      count += 1;
    } else if (typeof entry === "string" && entry.trim() !== "") {
      count += 1;
    } else if (isObject(entry) && (entry.completed === true || entry.done === true)) {
      count += 1;
    }
  }
  return count;
}

function pickNumber(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number.parseFloat(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function pickDate(record: Record<string, unknown>, keys: readonly string[]): Date | null {
  for (const key of keys) {
    const parsed = parseDateValue(record[key]);
    if (parsed) return parsed;
  }
  return null;
}

function readAssessmentPoints(): AssessmentPoint[] {
  const raw = readJson("nexforge_assessments_v1");

  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (isObject(raw)) {
    for (const key of ["runs", "assessments", "history", "results"]) {
      const candidate = raw[key];
      if (Array.isArray(candidate)) {
        list = candidate;
        break;
      }
    }
  }

  const points: AssessmentPoint[] = [];
  for (const entry of list) {
    if (!isObject(entry)) continue;
    if (entry.completed === false || entry.done === false) continue;

    const value = pickNumber(entry, ASSESSMENT_SCORE_KEYS);
    if (value === null) continue;

    const date = pickDate(entry, ASSESSMENT_DATE_KEYS);
    points.push({
      value,
      date,
      label: date ? date.toLocaleDateString() : `Run ${points.length + 1}`,
    });
  }

  points.sort((a, b) => (a.date?.getTime() ?? 0) - (b.date?.getTime() ?? 0));
  return points;
}

function normalizeDifficulty(value: unknown): Difficulty | null {
  if (typeof value !== "string") return null;
  const lowered = value.toLowerCase();
  if (lowered === "easy" || lowered === "medium" || lowered === "hard") {
    return lowered;
  }
  return null;
}

function loadProfile(): ProfileState {
  const raw = readJson(PROFILE_STORAGE_KEY);
  if (!isObject(raw)) return { ...DEFAULT_PROFILE };

  return {
    displayName:
      typeof raw.displayName === "string" ? raw.displayName : DEFAULT_PROFILE.displayName,
    handle: typeof raw.handle === "string" ? raw.handle : DEFAULT_PROFILE.handle,
    goal: typeof raw.goal === "string" ? raw.goal : DEFAULT_PROFILE.goal,
    dailyTargetMinutes:
      typeof raw.dailyTargetMinutes === "number" && Number.isFinite(raw.dailyTargetMinutes)
        ? Math.max(0, Math.min(600, Math.round(raw.dailyTargetMinutes)))
        : DEFAULT_PROFILE.dailyTargetMinutes,
  };
}

function formatScore(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1);
}

function BarRow({
  label,
  value,
  max,
  valueLabel,
  tone = "",
  module = false,
}: {
  label: string;
  value: number;
  max: number;
  valueLabel: string;
  tone?: string;
  module?: boolean;
}) {
  const width = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;

  return (
    <div className={`nf-bar-row${module ? " module" : ""}`}>
      <span className="nf-bar-label" title={label}>
        {label}
      </span>
      <span className="nf-bar">
        <span className={`nf-bar-fill ${tone}`.trim()} style={{ width: `${width}%` }} />
      </span>
      <span className="nf-bar-value">{valueLabel}</span>
    </div>
  );
}

function ProgressRing({ solved, total }: { solved: number; total: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const ratio = total > 0 ? Math.max(0, Math.min(1, solved / total)) : 0;

  return (
    <svg
      className="nf-ring"
      viewBox="0 0 120 120"
      role="img"
      aria-label={`${solved} of ${total} problems solved`}
    >
      <circle className="nf-ring-track" cx={60} cy={60} r={radius} />
      <circle
        className="nf-ring-fill"
        cx={60}
        cy={60}
        r={radius}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - ratio)}
        transform="rotate(-90 60 60)"
      />
      <text className="nf-ring-value" x={60} y={58} textAnchor="middle">
        {solved}
      </text>
      <text className="nf-ring-total" x={60} y={74} textAnchor="middle">
        of {total}
      </text>
    </svg>
  );
}

function RatingChart({ points }: { points: AssessmentPoint[] }) {
  if (points.length === 0) {
    return (
      <div className="nf-chart-empty">
        <strong>No completed assessments yet</strong>
        <span>Finish an MNC assessment to start plotting your rating.</span>
      </div>
    );
  }

  const width = 560;
  const height = 200;
  const padX = 36;
  const padY = 24;
  const innerWidth = width - padX * 2;
  const innerHeight = height - padY * 2;

  const values = points.map((point) => point.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = rawMax - rawMin;
  const min = rawMin - (span === 0 ? 10 : span * 0.08);
  const max = rawMax + (span === 0 ? 10 : span * 0.08);

  const x = (index: number) =>
    points.length === 1
      ? padX + innerWidth / 2
      : padX + (index / (points.length - 1)) * innerWidth;
  const y = (value: number) => padY + (1 - (value - min) / (max - min)) * innerHeight;

  const linePath = points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`,
    )
    .join(" ");
  const areaPath = `${linePath} L${x(points.length - 1).toFixed(1)},${(height - padY).toFixed(
    1,
  )} L${x(0).toFixed(1)},${(height - padY).toFixed(1)} Z`;

  return (
    <div className="nf-chart-wrap">
      <svg
        className="nf-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Assessment rating progression across ${points.length} completed runs`}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
          const gridY = padY + fraction * innerHeight;
          return (
            <line
              key={fraction}
              className="nf-chart-grid"
              x1={padX}
              x2={width - padX}
              y1={gridY}
              y2={gridY}
            />
          );
        })}

        {span === 0 ? (
          <text className="nf-chart-axis" x={6} y={y(rawMax) + 4}>
            {formatScore(rawMax)}
          </text>
        ) : (
          <>
            <text className="nf-chart-axis" x={6} y={y(rawMax) + 4}>
              {formatScore(rawMax)}
            </text>
            <text className="nf-chart-axis" x={6} y={y(rawMin) + 4}>
              {formatScore(rawMin)}
            </text>
          </>
        )}

        {points.length > 1 && <path className="nf-chart-area" d={areaPath} />}
        <path className="nf-chart-line" d={linePath} />
        {points.map((point, index) => (
          <circle
            key={`${point.label}-${index}`}
            className={`nf-chart-dot${index === points.length - 1 ? " last" : ""}`}
            cx={x(index)}
            cy={y(point.value)}
            r={index === points.length - 1 ? 4 : 3}
          >
            <title>{`${point.label}: ${formatScore(point.value)}`}</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

export default function Profile() {
  const [profile, setProfile] = useState<ProfileState>(loadProfile);
  const [problems, setProblems] = useState<ProblemSummaryDto[]>([]);
  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "error">("loading");
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [activityCounts, setActivityCounts] = useState<Map<string, number>>(readActivityCounts);

  useEffect(() => {
    let active = true;
    invoke<ProblemSummaryDto[]>("list_problems")
      .then((list) => {
        if (!active) return;
        setProblems(list);
        setCatalogState("ready");
      })
      .catch((error) => {
        if (!active) return;
        setCatalogError(typeof error === "string" ? error : String(error));
        setCatalogState("error");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // Ignore storage failures; the in-memory profile still works.
    }
  }, [profile]);

  // Every feature that logs activity fires this event, so the heatmap, streak
  // counters, and module bars refresh live while the profile is on screen.
  useEffect(() => {
    const refresh = () => setActivityCounts(readActivityCounts());
    window.addEventListener(ACTIVITY_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(ACTIVITY_UPDATED_EVENT, refresh);
  }, []);

  const updateProfile = useCallback((patch: Partial<ProfileState>) => {
    setProfile((current) => ({ ...current, ...patch }));
  }, []);

  const heatmapWeeks = useMemo(() => buildHeatmap(activityCounts), [activityCounts]);
  const streaks = useMemo(() => computeStreaks(activityCounts, new Date()), [activityCounts]);
  const assessmentPoints = useMemo(readAssessmentPoints, []);
  const assessmentCount = assessmentPoints.length;

  const solvedCount = useMemo(
    () => problems.filter((problem) => problem.completed).length,
    [problems],
  );

  const difficultyBreakdown = useMemo(() => {
    const buckets: Record<Difficulty, { solved: number; total: number }> = {
      easy: { solved: 0, total: 0 },
      medium: { solved: 0, total: 0 },
      hard: { solved: 0, total: 0 },
    };

    for (const problem of problems) {
      const difficulty = normalizeDifficulty(
        (problem as { difficulty?: unknown }).difficulty,
      );
      if (!difficulty) continue;

      buckets[difficulty].total += 1;
      if (problem.completed) buckets[difficulty].solved += 1;
    }

    return buckets;
  }, [problems]);

  const moduleStats = useMemo<ModuleStat[]>(
    () => [
      {
        label: "Academy",
        tone: "academy",
        done: countCompleted(readJson("nexforge_academy_done_v1")),
      },
      {
        label: "Bug Hunter",
        tone: "bug",
        done: countCompleted(readJson("nexforge_arena_done_v1")),
      },
      {
        label: "Dev Tools",
        tone: "devtools",
        done: countCompleted(readJson("nexforge_devtools_v1")),
      },
      {
        label: "MNC Assessments",
        tone: "assessments",
        done: assessmentCount,
      },
    ],
    [assessmentCount],
  );
  const moduleMax = Math.max(1, ...moduleStats.map((module) => module.done));

  const currentRating =
    assessmentCount > 0 ? assessmentPoints[assessmentCount - 1].value : null;
  const maxRating =
    assessmentCount > 0 ? Math.max(...assessmentPoints.map((point) => point.value)) : null;

  const initials =
    (profile.displayName.trim() || "NF")
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "NF";

  const handleExport = useCallback(() => {
    try {
      const payload: Record<string, unknown> = {};
      for (let index = 0; index < window.localStorage.length; index += 1) {
        const key = window.localStorage.key(index);
        if (!key || !key.startsWith("nexforge_")) continue;

        const raw = window.localStorage.getItem(key);
        if (raw === null) continue;

        try {
          payload[key] = JSON.parse(raw) as unknown;
        } catch {
          payload[key] = raw;
        }
      }

      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "nexforge-progress.json";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      // Ignore export failures; the rest of the screen stays usable.
    }
  }, []);

  return (
    <div className="nf-profile">
      <section className="nf-card nf-profile-head">
        <div className="nf-profile-identity">
          <div className="nf-profile-avatar" aria-hidden="true">
            {initials}
          </div>
          <div className="nf-profile-identity-text">
            <h1>{profile.displayName.trim() || "Your Profile"}</h1>
            <p className="nf-muted">
              {profile.handle.trim() || "@no-handle"}
              {profile.goal.trim() ? ` · Goal: ${profile.goal.trim()}` : ""}
            </p>
          </div>
        </div>

        <div className="nf-profile-actions">
          <span className="nf-status-pill">
            <span className="nf-status-dot ok" />
            <span className="nf-status-text">{streaks.current} day streak</span>
          </span>
          <button
            className="nf-topbar-btn"
            onClick={handleExport}
            title="Download every nexforge_* progress key as JSON"
          >
            Export Progress
          </button>
        </div>
      </section>

      <div className="nf-profile-grid">
        <section className="nf-card">
          <h2 className="nf-card-title">Identity</h2>
          <div className="nf-profile-form">
            <label className="nf-field">
              <span className="nf-field-label">Display name</span>
              <input
                className="nf-input"
                value={profile.displayName}
                maxLength={48}
                onChange={(event) => updateProfile({ displayName: event.target.value })}
              />
            </label>

            <label className="nf-field">
              <span className="nf-field-label">Handle</span>
              <input
                className="nf-input"
                value={profile.handle}
                maxLength={32}
                onChange={(event) => updateProfile({ handle: event.target.value })}
              />
            </label>

            <label className="nf-field">
              <span className="nf-field-label">Target goal</span>
              <input
                className="nf-input"
                value={profile.goal}
                maxLength={80}
                onChange={(event) => updateProfile({ goal: event.target.value })}
              />
            </label>

            <label className="nf-field">
              <span className="nf-field-label">Daily target (minutes)</span>
              <input
                className="nf-input"
                type="number"
                min={0}
                max={600}
                step={5}
                value={profile.dailyTargetMinutes}
                onChange={(event) => {
                  const parsed = Number.parseInt(event.target.value, 10);
                  updateProfile({
                    dailyTargetMinutes: Number.isFinite(parsed)
                      ? Math.max(0, Math.min(600, parsed))
                      : 0,
                  });
                }}
              />
            </label>
          </div>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Activity</h2>
          <div className="nf-profile-stats">
            <div className="nf-profile-stat">
              <span className="nf-profile-stat-value">{streaks.activeDays}</span>
              <span className="nf-profile-stat-label">Active days</span>
            </div>
            <div className="nf-profile-stat">
              <span className="nf-profile-stat-value">{streaks.current}</span>
              <span className="nf-profile-stat-label">Current streak</span>
            </div>
            <div className="nf-profile-stat">
              <span className="nf-profile-stat-value">{streaks.longest}</span>
              <span className="nf-profile-stat-label">Longest streak</span>
            </div>
          </div>
          <p className="nf-home-note nf-muted">
            Merges timestamps from assessments, arena, revision, dev tools, and projects with
            the date-count map in {ACTIVITY_LOG_STORAGE_KEY}.
          </p>
        </section>
      </div>

      <section className="nf-card nf-heat-card">
        <div className="nf-heat-head">
          <div>
            <h2 className="nf-card-title">Contribution Activity</h2>
            <p className="nf-home-note nf-muted">
              Last {HEATMAP_WEEKS} weeks of daily activity across your local progress.
            </p>
          </div>
          <div className="nf-heat-legend" aria-hidden="true">
            <span>Less</span>
            {[0, 1, 2, 3, 4].map((level) => (
              <span key={level} className={`nf-heat-cell nf-heat-${level}`} />
            ))}
            <span>More</span>
          </div>
        </div>

        <div className="nf-heatmap-scroll">
          <div
            className="nf-heatmap"
            role="img"
            aria-label={`Contribution heatmap for the last ${HEATMAP_WEEKS} weeks`}
          >
            {heatmapWeeks.map((week, weekIndex) => (
              <div className="nf-heat-week" key={weekIndex}>
                {week.map((cell) => (
                  <span
                    key={cell.key}
                    className={`nf-heat-cell nf-heat-${cell.level}${
                      cell.future ? " future" : ""
                    }`}
                    title={
                      cell.future
                        ? `${cell.key} (upcoming)`
                        : `${cell.key} · ${cell.count} ${
                            cell.count === 1 ? "activity" : "activities"
                          }`
                    }
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="nf-profile-columns">
        <section className="nf-card">
          <h2 className="nf-card-title">Solved Breakdown</h2>

          {catalogState === "loading" && (
            <p className="nf-profile-empty">Loading problem catalog…</p>
          )}
          {catalogState === "error" && (
            <p className="nf-profile-empty">Problem catalog unavailable: {catalogError}</p>
          )}

          {catalogState === "ready" && (
            <div className="nf-ring-row">
              <ProgressRing solved={solvedCount} total={problems.length} />
              <div className="nf-bar-list nf-bar-list-grow">
                {(["easy", "medium", "hard"] as const).map((difficulty) => (
                  <BarRow
                    key={difficulty}
                    label={difficulty[0].toUpperCase() + difficulty.slice(1)}
                    tone={difficulty}
                    value={difficultyBreakdown[difficulty].solved}
                    max={difficultyBreakdown[difficulty].total}
                    valueLabel={`${difficultyBreakdown[difficulty].solved}/${difficultyBreakdown[difficulty].total}`}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="nf-profile-divider" />
          <h3 className="nf-profile-subtitle">By Module</h3>
          <div className="nf-bar-list">
            {moduleStats.map((module) => (
              <BarRow
                key={module.label}
                label={module.label}
                tone={module.tone}
                value={module.done}
                max={moduleMax}
                valueLabel={`${module.done} done`}
                module
              />
            ))}
          </div>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Assessment Rating</h2>
          <div className="nf-profile-stats">
            <div className="nf-profile-stat">
              <span className="nf-profile-stat-value">
                {currentRating === null ? "—" : formatScore(currentRating)}
              </span>
              <span className="nf-profile-stat-label">Current</span>
            </div>
            <div className="nf-profile-stat">
              <span className="nf-profile-stat-value">
                {maxRating === null ? "—" : formatScore(maxRating)}
              </span>
              <span className="nf-profile-stat-label">Max</span>
            </div>
            <div className="nf-profile-stat">
              <span className="nf-profile-stat-value">{assessmentCount}</span>
              <span className="nf-profile-stat-label">Contests</span>
            </div>
          </div>

          <RatingChart points={assessmentPoints} />

          <p className="nf-home-note nf-muted">
            Plotted from completed runs stored in nexforge_assessments_v1.
          </p>
        </section>
      </div>
    </div>
  );
}
