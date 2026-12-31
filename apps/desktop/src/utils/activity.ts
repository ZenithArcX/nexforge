export const ACTIVITY_STORAGE_KEY = "nexforge_activity_log_v1";
export const ACTIVITY_UPDATED_EVENT = "nexforge:activity-updated";

export type ActivityLog = Record<string, number>;

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function loadActivity(): ActivityLog {
  try {
    const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: ActivityLog = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) result[k] = n;
    }
    return result;
  } catch {
    return {};
  }
}

export function logActivity(_source?: string, count = 1): void {
  try {
    const log = loadActivity();
    const key = todayIsoDate();
    const delta = Number.isFinite(count) && count > 0 ? Math.floor(count) : 1;
    log[key] = (log[key] ?? 0) + delta;
    localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(log));
    window.dispatchEvent(new Event(ACTIVITY_UPDATED_EVENT));
  } catch {
    // Ignore storage quota/serialization errors
  }
}
