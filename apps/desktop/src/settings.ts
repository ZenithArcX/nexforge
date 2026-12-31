import type { StudioSettings } from "./types";

/** `localStorage` key holding the persisted studio preferences. */
export const SETTINGS_STORAGE_KEY = "nexforge_settings_v1";

/** Legacy theme key, read once so existing users keep their choice. */
const LEGACY_THEME_KEY = "SI_SECRET_APIKEY_9HT4DPKG";

/** Defaults applied when no preferences have been stored yet. */
export const DEFAULT_SETTINGS: StudioSettings = {
  theme: "dark",
  editorFontSize: 14,
  tabSize: 4,
  aiProvider: "ollama",
  aiEndpoint: "http://localhost:11434",
  aiModel: "llama3.2",
  aiApiKey: "",
};

const FONT_SIZE_MIN = 12;
const FONT_SIZE_MAX = 20;

/** Clamps a font size into the supported 12-20px range. */
function clampFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.editorFontSize;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(value)));
}

/** Loads persisted settings, falling back to defaults for missing/invalid fields. */
export function loadSettings(): StudioSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_SETTINGS,
        theme: window.localStorage.getItem(LEGACY_THEME_KEY) === "light" ? "light" : "dark",
      };
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ...DEFAULT_SETTINGS };
    }
    const record = parsed as Record<string, unknown>;
    return {
      theme: record.theme === "light" ? "light" : "dark",
      editorFontSize:
        typeof record.editorFontSize === "number"
          ? clampFontSize(record.editorFontSize)
          : DEFAULT_SETTINGS.editorFontSize,
      tabSize: record.tabSize === 2 ? 2 : 4,
      aiProvider: record.aiProvider === "openai_compatible" ? "openai_compatible" : "ollama",
      aiEndpoint:
        typeof record.aiEndpoint === "string" && record.aiEndpoint.trim() !== ""
          ? record.aiEndpoint
          : DEFAULT_SETTINGS.aiEndpoint,
      aiModel:
        typeof record.aiModel === "string" && record.aiModel.trim() !== ""
          ? record.aiModel
          : DEFAULT_SETTINGS.aiModel,
      aiApiKey: typeof record.aiApiKey === "string" ? record.aiApiKey : "",
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Persists settings, ignoring storage failures. */
export function saveSettings(settings: StudioSettings) {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Settings still apply for this session.
  }
}
