import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ProblemSummaryDto, SubmissionResponse, TestCaseResultDto } from "../types";

/** Where finished assessment runs are persisted. */
const ASSESSMENTS_STORAGE_KEY = "nexforge_assessments_v1";

/** Newest-first cap so the stored blob stays small. */
const MAX_STORED_RUNS = 20;

type AssessmentMode = "practice" | "strict";

type QuestionStatus = "not-started" | "attempted" | "passed";

type FinishReason = "manual" | "timeout";

const STATUS_LABELS: Record<QuestionStatus, string> = {
  "not-started": "Not Started",
  attempted: "Attempted",
  passed: "Passed",
};

interface AssessmentPreset {
  id: string;
  label: string;
  company: string;
  /** Countdown length used by Strict Simulation. */
  minutes: number;
  /** How many catalog problems the paper bundles. */
  questionCount: number;
  /** Where to start slicing the live catalog, so presets differ. */
  problemOffset: number;
  blurb: string;
}

const PRESETS: AssessmentPreset[] = [
  {
    id: "tcs-nqt",
    label: "TCS NQT Style",
    company: "TCS",
    minutes: 45,
    questionCount: 3,
    problemOffset: 0,
    blurb:
      "Three mixed-difficulty questions against one 45-minute clock — the classic fresher screening shape.",
  },
  {
    id: "amazon-oa",
    label: "Amazon OA Style",
    company: "Amazon",
    minutes: 60,
    questionCount: 2,
    problemOffset: 1,
    blurb: "Two longer questions with a generous hour, mirroring an online assessment round.",
  },
  {
    id: "quick-drill",
    label: "Quick Drill",
    company: "NexForge",
    minutes: 20,
    questionCount: 2,
    problemOffset: 2,
    blurb: "A short warm-up drill for a coffee break: two questions, twenty minutes.",
  },
];

interface AssessmentQuestion {
  problemId: string;
  title: string;
  prompt: string;
  starterCode: string;
  hint: string;
  topic: string;
  difficulty: string;
  testCount: number;
}

interface QuestionState {
  source: string;
  status: QuestionStatus;
  scorePercent: number;
  /** Last graded submission for this question, if any. */
  result: SubmissionResponse | null;
  /** Practice-only stdin used by `Run Sample`. */
  sampleStdin: string;
  sampleResult: TestCaseResultDto | null;
}

interface RunningAssessment {
  preset: AssessmentPreset;
  mode: AssessmentMode;
  startedAt: number;
  /** Epoch ms when the strict clock hits zero; `null` in practice mode. */
  deadline: number | null;
  questions: AssessmentQuestion[];
  activeId: string;
  focusLosses: number;
}

interface AssessmentRunQuestion {
  problemId: string;
  title: string;
  status: QuestionStatus;
  scorePercent: number;
  timeSpentMs: number;
}

interface AssessmentRun {
  id: string;
  presetId: string;
  presetLabel: string;
  mode: AssessmentMode;
  startedAt: number;
  finishedAt: number;
  timeLimitSeconds: number;
  totalScorePercent: number;
  passedCount: number;
  totalCount: number;
  focusLosses: number;
  questions: AssessmentRunQuestion[];
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes}m ${String(totalSeconds % 60).padStart(2, "0")}s`;
}

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString();
}

function statusFromPassed(passed: boolean): QuestionStatus {
  return passed ? "passed" : "attempted";
}

/** Renders inline ``code`` spans inside a problem prompt. */
function renderPrompt(text: string): ReactNode[] {
  return text.split(/(`[^`]+`)/g).map((part, index) =>
    part.startsWith("`") && part.endsWith("`") ? (
      <code key={index} className="nf-inline-code">
        {part.slice(1, -1)}
      </code>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

type TokenKind = "plain" | "comment" | "string" | "keyword" | "builtin" | "number";

interface Token {
  kind: TokenKind;
  text: string;
}

const PY_KEYWORDS = new Set([
  "def",
  "class",
  "return",
  "if",
  "elif",
  "else",
  "for",
  "while",
  "in",
  "and",
  "or",
  "not",
  "True",
  "False",
  "None",
  "import",
  "from",
  "as",
  "with",
  "try",
  "except",
  "finally",
  "pass",
  "break",
  "continue",
  "lambda",
  "yield",
  "raise",
  "assert",
  "del",
  "is",
  "global",
  "nonlocal",
]);

const PY_BUILTINS = new Set([
  "print",
  "input",
  "len",
  "range",
  "int",
  "str",
  "float",
  "list",
  "dict",
  "set",
  "tuple",
  "map",
  "sum",
  "min",
  "max",
  "sorted",
  "enumerate",
  "zip",
  "abs",
  "round",
  "isinstance",
  "type",
]);

const NUMBER_PATTERN =
  /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/;

/**
 * Minimal Python tokenizer for the shared `.tok-*` palette.
 *
 * Kept local to this screen so the assessment view does not reach into another
 * screen's internals; folding it into a shared module is a separate task.
 */
function tokenizePython(source: string): Token[] {
  const tokens: Token[] = [];
  let plain = "";
  let index = 0;

  const flushPlain = () => {
    if (plain === "") return;
    tokens.push({ kind: "plain", text: plain });
    plain = "";
  };

  while (index < source.length) {
    const char = source.charAt(index);

    if (char === "#") {
      flushPlain();
      let end = index;
      while (end < source.length && source.charAt(end) !== "\n") end += 1;
      tokens.push({ kind: "comment", text: source.slice(index, end) });
      index = end;
      continue;
    }

    if (char === '"' || char === "'") {
      flushPlain();
      const triple = source.startsWith(char.repeat(3), index);
      const delimiter = triple ? char.repeat(3) : char;
      let end = index + delimiter.length;
      while (end < source.length) {
        if (source.charAt(end) === "\\") {
          end += 2;
          continue;
        }
        if (source.startsWith(delimiter, end)) {
          end += delimiter.length;
          break;
        }
        if (!triple && source.charAt(end) === "\n") break;
        end += 1;
      }
      tokens.push({ kind: "string", text: source.slice(index, end) });
      index = end;
      continue;
    }

    if (char >= "0" && char <= "9") {
      const match = NUMBER_PATTERN.exec(source.slice(index));
      if (match) {
        flushPlain();
        tokens.push({ kind: "number", text: match[0] });
        index += match[0].length;
        continue;
      }
    }

    if (/[A-Za-z_]/.test(char)) {
      flushPlain();
      let end = index;
      while (end < source.length && /[A-Za-z0-9_]/.test(source.charAt(end))) end += 1;
      const word = source.slice(index, end);
      tokens.push({
        kind: PY_KEYWORDS.has(word) ? "keyword" : PY_BUILTINS.has(word) ? "builtin" : "plain",
        text: word,
      });
      index = end;
      continue;
    }

    plain += char;
    index += 1;
  }

  flushPlain();
  return tokens;
}

function highlightPython(code: string): ReactNode[] {
  return tokenizePython(code).map((token, index) =>
    token.kind === "plain" ? (
      <span key={index}>{token.text}</span>
    ) : (
      <span key={index} className={`tok-${token.kind}`}>
        {token.text}
      </span>
    ),
  );
}

function isAssessmentRun(value: unknown): value is AssessmentRun {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.presetId === "string" &&
    typeof record.presetLabel === "string" &&
    (record.mode === "practice" || record.mode === "strict") &&
    typeof record.startedAt === "number" &&
    typeof record.finishedAt === "number" &&
    typeof record.timeLimitSeconds === "number" &&
    typeof record.totalScorePercent === "number" &&
    typeof record.passedCount === "number" &&
    typeof record.totalCount === "number" &&
    typeof record.focusLosses === "number" &&
    Array.isArray(record.questions)
  );
}

function loadRuns(): AssessmentRun[] {
  try {
    const raw = window.localStorage.getItem(ASSESSMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isAssessmentRun).slice(0, MAX_STORED_RUNS);
  } catch {
    return [];
  }
}

function persistRuns(runs: AssessmentRun[]) {
  try {
    window.localStorage.setItem(ASSESSMENTS_STORAGE_KEY, JSON.stringify(runs));
  } catch {
    // Storage may be unavailable; the in-memory report still renders.
  }
}

/**
 * Picks the paper's questions from the live catalog.
 *
 * Presets never hard-code problem ids: the catalog is the source of truth, so
 * each preset slices it from its own offset (wrapping) and keeps working when
 * external problem packs add or remove entries.
 */
function resolveQuestions(
  preset: AssessmentPreset,
  problems: ProblemSummaryDto[],
): AssessmentQuestion[] {
  if (problems.length === 0) return [];

  const count = Math.min(preset.questionCount, problems.length);
  const start = preset.problemOffset % problems.length;
  const questions: AssessmentQuestion[] = [];

  for (let position = 0; position < count; position += 1) {
    const problem = problems[(start + position) % problems.length];
    if (!problem) continue;
    questions.push({
      problemId: problem.id,
      title: problem.title,
      prompt: problem.prompt,
      starterCode: problem.starter_code,
      hint: problem.hint,
      topic: problem.topic,
      difficulty: problem.difficulty,
      testCount: problem.test_count,
    });
  }

  return questions;
}

function buildReport(
  run: RunningAssessment,
  states: Record<string, QuestionState>,
  timings: Record<string, number>,
): AssessmentRun {
  const questions: AssessmentRunQuestion[] = run.questions.map((question) => {
    const state = states[question.problemId];
    const timing = timings[question.problemId];
    return {
      problemId: question.problemId,
      title: question.title,
      status: state ? state.status : "not-started",
      scorePercent: state ? state.scorePercent : 0,
      timeSpentMs: Math.max(0, Math.round(typeof timing === "number" ? timing : 0)),
    };
  });

  const totalScorePercent =
    questions.length === 0
      ? 0
      : Math.round(
          questions.reduce((sum, question) => sum + question.scorePercent, 0) / questions.length,
        );

  return {
    id: `assessment-${run.startedAt}-${Date.now()}`,
    presetId: run.preset.id,
    presetLabel: run.preset.label,
    mode: run.mode,
    startedAt: run.startedAt,
    finishedAt: Date.now(),
    timeLimitSeconds: run.preset.minutes * 60,
    totalScorePercent,
    passedCount: questions.filter((question) => question.status === "passed").length,
    totalCount: questions.length,
    focusLosses: run.focusLosses,
    questions,
  };
}

/** Company-style timed multi-problem assessment simulator. */
export default function MncAssessments() {
  const [problems, setProblems] = useState<ProblemSummaryDto[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [presetId, setPresetId] = useState(PRESETS[0].id);
  const [mode, setMode] = useState<AssessmentMode>("practice");
  const [run, setRun] = useState<RunningAssessment | null>(null);
  const [states, setStates] = useState<Record<string, QuestionState>>({});
  const [report, setReport] = useState<AssessmentRun | null>(null);
  const [history, setHistory] = useState<AssessmentRun[]>(loadRuns);
  const [now, setNow] = useState(() => Date.now());
  const [hintOpen, setHintOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sampleRunning, setSampleRunning] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  /** Per-question accumulated milliseconds, keyed by problem id. */
  const timeRef = useRef<Record<string, number>>({});
  const segmentStartRef = useRef<number | null>(null);
  const segmentQuestionRef = useRef<string | null>(null);
  const finishingRef = useRef(false);
  const finishRef = useRef<(reason: FinishReason) => void>(() => {});

  const activeId = run ? run.activeId : null;
  const activeQuestion = run
    ? run.questions.find((question) => question.problemId === run.activeId)
    : undefined;
  const activeState = activeQuestion ? states[activeQuestion.problemId] : undefined;
  const source = activeState ? activeState.source : "";
  const highlighted = useMemo(() => highlightPython(source), [source]);
  const activeIndex =
    run && activeQuestion
      ? run.questions.findIndex((question) => question.problemId === activeQuestion.problemId)
      : -1;
  const remainingSeconds =
    run && run.deadline !== null ? Math.max(0, Math.ceil((run.deadline - now) / 1000)) : 0;
  const elapsedSeconds = run ? Math.max(0, Math.floor((now - run.startedAt) / 1000)) : 0;
  const strictRunning = run !== null && run.mode === "strict";

  useEffect(() => {
    let active = true;
    invoke<ProblemSummaryDto[]>("list_problems")
      .then((list) => {
        if (active) setProblems(list);
      })
      .catch((error) => {
        if (active) setCatalogError(typeof error === "string" ? error : String(error));
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!run) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [run]);

  useEffect(() => {
    if (activeId === null) return;
    openSegment(activeId);
  }, [activeId]);

  // Keep the latest `finish` reachable from timer/listener callbacks without
  // re-subscribing on every state change.
  useEffect(() => {
    finishRef.current = (reason) => {
      void finish(reason);
    };
  });

  useEffect(() => {
    if (!run || run.mode !== "strict") return;
    if (remainingSeconds > 0) return;
    finishRef.current("timeout");
  }, [run, remainingSeconds]);

  useEffect(() => {
    if (!strictRunning) return;
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        setRun((current) =>
          current ? { ...current, focusLosses: current.focusLosses + 1 } : current,
        );
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [strictRunning]);

  function closeSegment() {
    const questionId = segmentQuestionRef.current;
    const startedAt = segmentStartRef.current;
    if (questionId !== null && startedAt !== null) {
      const previous = timeRef.current[questionId];
      timeRef.current[questionId] =
        (typeof previous === "number" ? previous : 0) + (Date.now() - startedAt);
    }
    segmentQuestionRef.current = null;
    segmentStartRef.current = null;
  }

  function openSegment(problemId: string) {
    closeSegment();
    segmentStartRef.current = Date.now();
    segmentQuestionRef.current = problemId;
  }

  function startAssessment(preset: AssessmentPreset, nextMode: AssessmentMode) {
    const questions = resolveQuestions(preset, problems);
    const first = questions[0];
    if (!first) return;

    const nextStates: Record<string, QuestionState> = {};
    for (const question of questions) {
      nextStates[question.problemId] = {
        source: question.starterCode,
        status: "not-started",
        scorePercent: 0,
        result: null,
        sampleStdin: "",
        sampleResult: null,
      };
    }

    const startedAt = Date.now();
    timeRef.current = {};
    segmentStartRef.current = startedAt;
    segmentQuestionRef.current = first.problemId;

    setStates(nextStates);
    setReport(null);
    setSubmitError(null);
    setSampleError(null);
    setHintOpen(false);
    setNow(startedAt);
    setRun({
      preset,
      mode: nextMode,
      startedAt,
      deadline: nextMode === "strict" ? startedAt + preset.minutes * 60_000 : null,
      questions,
      activeId: first.problemId,
      focusLosses: 0,
    });
  }

  function startSelectedAssessment() {
    const preset = PRESETS.find((entry) => entry.id === presetId);
    if (!preset) return;
    startAssessment(preset, mode);
  }

  function switchQuestion(problemId: string) {
    setRun((current) => (current ? { ...current, activeId: problemId } : current));
    setHintOpen(false);
    setSubmitError(null);
    setSampleError(null);
  }

  function updateSource(value: string) {
    if (!activeQuestion) return;
    const problemId = activeQuestion.problemId;
    setStates((previous) => {
      const current = previous[problemId];
      if (!current) return previous;
      return { ...previous, [problemId]: { ...current, source: value } };
    });
  }

  function updateSampleStdin(value: string) {
    if (!activeQuestion) return;
    const problemId = activeQuestion.problemId;
    setStates((previous) => {
      const current = previous[problemId];
      if (!current) return previous;
      return { ...previous, [problemId]: { ...current, sampleStdin: value } };
    });
  }

  function handleEditorScroll() {
    const editor = editorRef.current;
    const highlight = highlightRef.current;
    if (!editor || !highlight) return;
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
  }

  function handleEditorKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void submitQuestion();
      return;
    }

    if (event.key === "Tab") {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const indent = "    ";
      updateSource(`${source.slice(0, start)}${indent}${source.slice(end)}`);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + indent.length;
      });
      return;
    }

    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const lineStart = source.lastIndexOf("\n", start - 1) + 1;
      const currentLine = source.slice(lineStart, start);
      const leading = currentLine.match(/^[ \t]*/)?.[0] ?? "";
      const indent = currentLine.trimEnd().endsWith(":") ? `${leading}    ` : leading;
      updateSource(`${source.slice(0, start)}\n${indent}${source.slice(end)}`);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 1 + indent.length;
      });
    }
  }

  async function runSample() {
    if (!activeQuestion || !activeState || sampleRunning) return;
    const problemId = activeQuestion.problemId;
    setSampleRunning(true);
    setSampleError(null);
    try {
      const response = await invoke<TestCaseResultDto>("run_custom_stdin", {
        source: activeState.source,
        stdin: run && run.mode === "strict" ? "" : activeState.sampleStdin,
      });
      setStates((previous) => {
        const current = previous[problemId];
        if (!current) return previous;
        return { ...previous, [problemId]: { ...current, sampleResult: response } };
      });
    } catch (error) {
      setSampleError(typeof error === "string" ? error : String(error));
    } finally {
      setSampleRunning(false);
    }
  }

  async function submitQuestion() {
    if (!activeQuestion || !activeState || submitting) return;
    const problemId = activeQuestion.problemId;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const response = await invoke<SubmissionResponse>("run_catalog_submission", {
        problemId,
        source: activeState.source,
      });
      setStates((previous) => {
        const current = previous[problemId];
        if (!current) return previous;
        return {
          ...previous,
          [problemId]: {
            ...current,
            status: statusFromPassed(response.passed),
            scorePercent: response.score_percent,
            result: response,
          },
        };
      });
    } catch (error) {
      setSubmitError(typeof error === "string" ? error : String(error));
    } finally {
      setSubmitting(false);
    }
  }

  async function finish(reason: FinishReason) {
    if (!run || finishingRef.current) return;
    finishingRef.current = true;
    setFinishing(true);
    closeSegment();

    let finalStates = states;
    if (reason === "timeout") {
      // Auto-submit grades every draft that has not already passed.
      for (const question of run.questions) {
        const state = finalStates[question.problemId];
        if (!state || state.status === "passed") continue;
        try {
          const response = await invoke<SubmissionResponse>("run_catalog_submission", {
            problemId: question.problemId,
            source: state.source,
          });
          finalStates = {
            ...finalStates,
            [question.problemId]: {
              ...state,
              status: statusFromPassed(response.passed),
              scorePercent: response.score_percent,
              result: response,
            },
          };
        } catch {
          finalStates = {
            ...finalStates,
            [question.problemId]: { ...state, status: "attempted" },
          };
        }
      }
    }

    const record = buildReport(run, finalStates, timeRef.current);
    setStates(finalStates);
    setReport(record);
    setHistory((previous) => {
      const next = [record, ...previous].slice(0, MAX_STORED_RUNS);
      persistRuns(next);
      return next;
    });
    setRun(null);
    setSubmitting(false);
    setSampleRunning(false);
    setFinishing(false);
    finishingRef.current = false;
  }

  function retake() {
    if (!report) return;
    const preset = PRESETS.find((entry) => entry.id === report.presetId);
    if (!preset) {
      setReport(null);
      return;
    }
    const nextMode = report.mode;
    setPresetId(preset.id);
    setMode(nextMode);
    setReport(null);
    startAssessment(preset, nextMode);
  }

  if (run && activeQuestion && activeState) {
    const lowTime = run.mode === "strict" && remainingSeconds <= 60;

    return (
      <div className="nf-practice">
        <div className="nf-subtoolbar">
          <span className="nf-editor-meta">{run.preset.label}</span>
          <span className="nf-topbar-status">
            {run.mode === "strict" ? "Strict Simulation" : "Practice"}
          </span>
          <span className="nf-subtoolbar-spacer" />
          {run.mode === "strict" && (
            <span className="nf-topbar-status" title="Times this window lost focus">
              Focus lost: {run.focusLosses}
            </span>
          )}
          <span
            className="nf-topbar-status"
            title={run.mode === "strict" ? "Time remaining" : "Time elapsed"}
            style={
              lowTime
                ? { color: "var(--nf-accent-red)", borderColor: "var(--nf-accent-red)" }
                : undefined
            }
          >
            {run.mode === "strict" ? formatClock(remainingSeconds) : formatClock(elapsedSeconds)}
          </span>
          <button
            className="nf-topbar-run"
            onClick={() => finishRef.current("manual")}
            disabled={finishing}
          >
            {finishing ? "Grading…" : "Finish Assessment"}
          </button>
        </div>

        <div className="nf-subtoolbar">
          <div className="nf-pills">
            {run.questions.map((question, position) => {
              const state = states[question.problemId];
              const status = state ? state.status : "not-started";
              return (
                <button
                  key={question.problemId}
                  className={`nf-pill ${question.problemId === run.activeId ? "active" : ""}`}
                  onClick={() => switchQuestion(question.problemId)}
                  title={question.title}
                >
                  {position + 1} · {STATUS_LABELS[status]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="nf-body">
          <aside className="nf-left-pane" style={{ flexBasis: "340px" }}>
            <div className="nf-pane-tabs">
              <span className="nf-tab active">
                Question {activeIndex + 1} of {run.questions.length}
              </span>
            </div>
            <div className="nf-pane-body">
              <article className="nf-description">
                <h2 className="nf-desc-title">{activeQuestion.title}</h2>
                <div className="nf-tags">
                  <span className="nf-tag">{activeQuestion.topic}</span>
                  <span className={`nf-tag nf-tag-${activeQuestion.difficulty}`}>
                    {activeQuestion.difficulty}
                  </span>
                  <span className="nf-tag">{activeQuestion.testCount} tests</span>
                </div>
                <p className="nf-prompt">{renderPrompt(activeQuestion.prompt)}</p>

                {run.mode === "practice" && activeQuestion.hint && (
                  <div className="nf-hint-block">
                    <button
                      className="nf-hint-toggle"
                      onClick={() => setHintOpen((open) => !open)}
                      aria-expanded={hintOpen}
                    >
                      {hintOpen ? "Hide hint" : "Show hint"}
                    </button>
                    {hintOpen && <p className="nf-hint">{renderPrompt(activeQuestion.hint)}</p>}
                  </div>
                )}

                {run.mode === "strict" && (
                  <p className="nf-muted nf-home-note">Hints are disabled in Strict Simulation.</p>
                )}

                {run.mode === "practice" && (
                  <label>
                    <span>Sample stdin</span>
                    <textarea
                      className="nf-scratch-input"
                      value={activeState.sampleStdin}
                      placeholder="Lines fed to the program's stdin during Run Sample"
                      onChange={(event) => updateSampleStdin(event.target.value)}
                      rows={3}
                      spellCheck={false}
                    />
                  </label>
                )}
              </article>
            </div>
          </aside>

          <section className="nf-right-pane">
            <div className="nf-editor-area" style={{ flex: "1 1 60%" }}>
              <label>
                <span className="nf-editor-meta">
                  Python · <kbd>Tab</kbd> = 4 spaces · <kbd>Ctrl+Enter</kbd> to submit
                </span>
                <div className="nf-editor-box">
                  <div className="nf-editor-stack">
                    <pre className="editor-highlight" ref={highlightRef} aria-hidden="true">
                      {highlighted}
                    </pre>
                    <textarea
                      className="nf-editor-textarea"
                      ref={editorRef}
                      value={source}
                      onChange={(event) => updateSource(event.target.value)}
                      onKeyDown={handleEditorKeyDown}
                      onScroll={handleEditorScroll}
                      spellCheck={false}
                      wrap="off"
                      aria-label="Assessment source"
                    />
                  </div>
                </div>
              </label>
            </div>

            <div className="nf-subtoolbar">
              <button
                className="nf-topbar-btn"
                onClick={() => void runSample()}
                disabled={sampleRunning || submitting}
              >
                {sampleRunning ? "Running…" : "Run Sample"}
              </button>
              <span className="nf-subtoolbar-spacer" />
              <span className="nf-editor-meta">
                {activeState.result ? `Scored ${activeState.scorePercent}%` : "Not graded yet"}
              </span>
              <button
                className="nf-topbar-run"
                onClick={() => void submitQuestion()}
                disabled={submitting}
              >
                {submitting ? "Grading…" : "Submit Question"}
              </button>
            </div>

            <div className="nf-console-body" style={{ flex: "1 1 40%" }}>
              {submitError && (
                <div className="nf-error">
                  <strong>Error:</strong> {submitError}
                </div>
              )}

              {sampleError && (
                <div className="nf-error">
                  <strong>Run error:</strong> {sampleError}
                </div>
              )}

              {activeState.sampleResult && (
                <div
                  className={`nf-scratch-result ${
                    activeState.sampleResult.passed ? "pass" : "fail"
                  }`}
                >
                  <div className="nf-stats">
                    <span>
                      <strong>Sample run</strong>
                    </span>
                    <span>Exit: {activeState.sampleResult.exit_code ?? "killed"}</span>
                    <span>Time: {activeState.sampleResult.duration_ms}ms</span>
                  </div>
                  <div className="nf-io-grid">
                    <div className="nf-io">
                      <div className="nf-io-label">stdout</div>
                      <pre>{activeState.sampleResult.actual_stdout || "(empty)"}</pre>
                    </div>
                    <div className="nf-io">
                      <div className="nf-io-label">stderr</div>
                      <pre>{activeState.sampleResult.stderr || "(empty)"}</pre>
                    </div>
                  </div>
                </div>
              )}

              {activeState.result && (
                <section
                  className={`nf-result ${activeState.result.passed ? "pass" : "fail"}`}
                >
                  <div className="nf-stats">
                    <span>
                      <strong>{activeState.result.passed ? "PASS" : "FAIL"}</strong> (
                      {activeState.result.passed_count}/{activeState.result.total_count})
                    </span>
                    <span>Score: {activeState.result.score_percent}%</span>
                    <span>Best: {activeState.result.best_score_percent}%</span>
                    <span>Attempts: {activeState.result.attempts}</span>
                  </div>

                  {activeState.result.results.map((testCase) => (
                    <div key={testCase.test_id} className="nf-case">
                      <div className="nf-case-head">
                        <span>
                          {testCase.passed ? "✓" : "✗"} {testCase.test_id}
                        </span>
                        <span>
                          {testCase.status} · exit {testCase.exit_code ?? "killed"} ·{" "}
                          {testCase.duration_ms}ms
                        </span>
                      </div>
                      {testCase.hidden ? (
                        <span className="nf-hidden-badge">Hidden test case</span>
                      ) : testCase.passed ? (
                        <pre>{testCase.actual_stdout || "(empty stdout)"}</pre>
                      ) : (
                        <div className="nf-io-grid">
                          <div className="nf-io">
                            <div className="nf-io-label">stdin</div>
                            <pre>{testCase.stdin || "(empty)"}</pre>
                          </div>
                          <div className="nf-io">
                            <div className="nf-io-label">expected</div>
                            <pre>{testCase.expected_stdout || "(empty)"}</pre>
                          </div>
                          <div className="nf-io">
                            <div className="nf-io-label">actual</div>
                            <pre>{testCase.actual_stdout || "(empty)"}</pre>
                          </div>
                        </div>
                      )}
                      {!testCase.hidden && testCase.stderr && (
                        <pre className="nf-stderr">{testCase.stderr}</pre>
                      )}
                    </div>
                  ))}
                </section>
              )}

              {!activeState.result && !activeState.sampleResult && !submitError && !sampleError && (
                <p className="nf-muted nf-home-note">
                  Use Run Sample for a quick check, or Submit Question to grade against every test
                  case.
                </p>
              )}
            </div>
          </section>
        </div>
      </div>
    );
  }

  if (report) {
    const elapsed = Math.max(0, report.finishedAt - report.startedAt);

    return (
      <div className="nf-practice">
        <div className="nf-subtoolbar">
          <span className="nf-editor-meta">Report card</span>
          <span className="nf-subtoolbar-spacer" />
          <button className="nf-topbar-btn" onClick={() => setReport(null)}>
            New assessment
          </button>
          <button className="nf-topbar-run" onClick={retake}>
            Retake
          </button>
        </div>

        <div className="nf-home">
          <div className="nf-home-hero">
            <div>
              <h1>
                {report.presetLabel} ·{" "}
                {report.mode === "strict" ? "Strict Simulation" : "Practice"}
              </h1>
              <p className="nf-muted nf-home-note">
                Finished {formatDateTime(report.finishedAt)}
              </p>
            </div>
          </div>

          <div className="nf-home-grid">
            <article className="nf-card">
              <h2 className="nf-card-title">Total score</h2>
              <p className="nf-home-metric">{report.totalScorePercent}%</p>
              <p className="nf-muted nf-home-note">
                Average across {report.totalCount} question
                {report.totalCount === 1 ? "" : "s"}
              </p>
            </article>

            <article className="nf-card">
              <h2 className="nf-card-title">Passed</h2>
              <p className="nf-home-metric">
                {report.passedCount}/{report.totalCount}
              </p>
              <p className="nf-muted nf-home-note">
                {report.totalCount - report.passedCount} still failing
              </p>
            </article>

            <article className="nf-card">
              <h2 className="nf-card-title">Time used</h2>
              <p className="nf-home-metric">{formatDuration(elapsed)}</p>
              <p className="nf-muted nf-home-note">Limit {formatClock(report.timeLimitSeconds)}</p>
            </article>

            <article className="nf-card">
              <h2 className="nf-card-title">Focus losses</h2>
              <p className="nf-home-metric">{report.focusLosses}</p>
              <p className="nf-muted nf-home-note">
                {report.mode === "strict"
                  ? "Counted while the window was hidden"
                  : "Not tracked in practice mode"}
              </p>
            </article>
          </div>

          <article className="nf-card">
            <h2 className="nf-card-title">Per-question breakdown</h2>
            <table className="nf-history-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Question</th>
                  <th>Verdict</th>
                  <th>Score</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {report.questions.map((question, position) => (
                  <tr key={`${question.problemId}-${position}`}>
                    <td>{position + 1}</td>
                    <td>{question.title}</td>
                    <td>
                      <span
                        className={`nf-history-badge ${
                          question.status === "passed" ? "pass" : "miss"
                        }`}
                      >
                        {STATUS_LABELS[question.status]}
                      </span>
                    </td>
                    <td>{question.scorePercent}%</td>
                    <td>{formatDuration(question.timeSpentMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        </div>
      </div>
    );
  }

  return (
    <div className="nf-practice">
      <div className="nf-subtoolbar">
        <span className="nf-editor-meta">MNC Assessments</span>
        <span className="nf-subtoolbar-spacer" />
        <span className="nf-muted nf-home-note">Runs locally · results saved on this machine</span>
      </div>

      <div className="nf-home">
        <div className="nf-home-hero">
          <div>
            <h1>MNC Assessments</h1>
            <p className="nf-muted nf-home-note">
              Company-style papers drawn from your local problem catalog. Pick a preset, pick a
              mode, then work through the questions against one clock.
            </p>
          </div>
        </div>

        {catalogError && (
          <div className="nf-error">
            <strong>Catalog error:</strong> {catalogError}
          </div>
        )}

        <div className="nf-home-grid">
          {PRESETS.map((preset) => {
            const questions = resolveQuestions(preset, problems);
            const selected = preset.id === presetId;
            return (
              <article key={preset.id} className="nf-card">
                <h2 className="nf-card-title">{preset.company}</h2>
                <p className="nf-home-metric">{preset.label}</p>
                <p className="nf-muted nf-home-note">
                  {preset.minutes} min · {questions.length} question
                  {questions.length === 1 ? "" : "s"}
                </p>
                <p className="nf-muted nf-home-note">{preset.blurb}</p>
                <div className="nf-tags">
                  {questions.map((question) => (
                    <span key={question.problemId} className="nf-tag">
                      {question.title}
                    </span>
                  ))}
                  {questions.length === 0 && <span className="nf-tag">Catalog empty</span>}
                </div>
                <div className="nf-quick-actions">
                  <button
                    className={selected ? "nf-run" : "nf-reset"}
                    onClick={() => setPresetId(preset.id)}
                    disabled={questions.length === 0}
                  >
                    {selected ? "Selected" : "Select"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        <article className="nf-card">
          <h2 className="nf-card-title">Mode</h2>
          <div className="nf-pills">
            <button
              className={`nf-pill ${mode === "practice" ? "active" : ""}`}
              onClick={() => setMode("practice")}
            >
              Practice · untimed, hints on
            </button>
            <button
              className={`nf-pill ${mode === "strict" ? "active" : ""}`}
              onClick={() => setMode("strict")}
            >
              Strict Simulation · countdown, no hints
            </button>
          </div>
          <p className="nf-muted nf-home-note">
            {mode === "strict"
              ? "The clock starts immediately and auto-submits at 00:00. Leaving the window counts as a focus loss."
              : "No clock and hints are available. Use this to learn the paper before running it strict."}
          </p>
          <div className="nf-quick-actions">
            <button
              className="nf-topbar-run"
              onClick={startSelectedAssessment}
              disabled={catalogLoading || problems.length === 0}
            >
              {catalogLoading ? "Loading catalog…" : "Start Assessment"}
            </button>
          </div>
        </article>

        {history.length > 0 && (
          <article className="nf-card">
            <h2 className="nf-card-title">Recent runs</h2>
            <table className="nf-history-table">
              <thead>
                <tr>
                  <th>Paper</th>
                  <th>Mode</th>
                  <th>Score</th>
                  <th>Passed</th>
                  <th>Focus</th>
                  <th>Finished</th>
                </tr>
              </thead>
              <tbody>
                {history.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.presetLabel}</td>
                    <td>{entry.mode === "strict" ? "Strict" : "Practice"}</td>
                    <td>{entry.totalScorePercent}%</td>
                    <td>
                      {entry.passedCount}/{entry.totalCount}
                    </td>
                    <td>{entry.focusLosses}</td>
                    <td className="nf-history-id">{formatDateTime(entry.finishedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
      </div>
    </div>
  );
}
