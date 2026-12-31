/** Serialized catalog entry returned by `list_problems`. */
export interface ProblemSummaryDto {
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

/** Serialized per-test-case outcome returned by the Tauri commands. */
export interface TestCaseResultDto {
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

/** Serialized submission outcome returned by `run_catalog_submission`. */
export interface SubmissionResponse {
  passed: boolean;
  score_percent: number;
  passed_count: number;
  total_count: number;
  attempts: number;
  best_score_percent: number;
  completed: boolean;
  results: TestCaseResultDto[];
}

/** Serialized summary of a past submission returned by `list_submissions`. */
export interface SubmissionSummaryDto {
  id: string;
  problem_id: string;
  language: string;
  passed: boolean;
  score_percent: number;
}

/** Identifiers for every screen reachable from the studio shell. */
export type ScreenId =
  | "home"
  | "academy"
  | "epub-reader"
  | "practice"
  | "arena"
  | "assessments"
  | "mentor"
  | "observatory"
  | "devtools"
  | "extensions"
  | "projects"
  | "revision"
  | "profile"
  | "settings"
  | "diagnostics";

/** Navigation metadata for a single screen. */
export interface ScreenDefinition {
  id: ScreenId;
  label: string;
  group: "main" | "personal";
  icon: string;
}

/** Serialized environment diagnostics returned by `get_diagnostics`. */
export interface DiagnosticsDto {
  python_binary: string;
  python_version: string;
  python_healthy: boolean;
  catalog_count: number;
  external_problems_dir: string;
  external_problems_dir_exists: boolean;
  storage_path: string;
  storage_exists: boolean;
  storage_size_bytes: number;
}

/** Supported AI transport flavours for the mentor. */
export type AiProvider = "ollama" | "openai_compatible";

/** Persisted studio preferences stored under `nexforge_settings_v1`. */
export interface StudioSettings {
  theme: "dark" | "light";
  editorFontSize: number;
  tabSize: 2 | 4;
  /** Which wire format the mentor speaks. */
  aiProvider: AiProvider;
  aiEndpoint: string;
  aiModel: string;
  /** Bearer token for `openai_compatible`; empty for Ollama. */
  aiApiKey: string;
}
