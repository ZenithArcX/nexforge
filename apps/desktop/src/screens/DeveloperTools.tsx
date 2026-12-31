import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { TestCaseResultDto } from "../types";

/** Which lab the segmented control is showing. */
type LabTab = "git" | "testing" | "security";

/** Local storage key holding the completed lab ids. */
const DONE_STORAGE_KEY = "nexforge_devtools_v1";

/** Label + id for each entry in the segmented control. */
const LAB_TABS: { id: LabTab; label: string }[] = [
  { id: "git", label: "Git Lab" },
  { id: "testing", label: "Testing Lab (pytest)" },
  { id: "security", label: "Security Lab" },
];

/** Message shown once every step of a Git scenario is done. */
const COMPLETE_MESSAGE = "All steps complete. Reset the scenario to replay.";

/** Reads completed lab ids, dropping anything that is not `true`. */
function loadDone(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(DONE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const done: Record<string, boolean> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (value === true) {
        done[id] = true;
      }
    }
    return done;
  } catch {
    return {};
  }
}

/** Persists the completion map; failures leave the session usable. */
function persistDone(done: Record<string, boolean>) {
  try {
    window.localStorage.setItem(DONE_STORAGE_KEY, JSON.stringify(done));
  } catch {
    // Storage may be unavailable; completion still counts for this session.
  }
}

/** One validated step in a simulated Git scenario. */
interface GitStep {
  /** What the learner must accomplish, in plain English. */
  goal: string;
  /** Accepted command spellings, matched case-insensitively. */
  accepted: string[];
  /** Lines the simulated shell prints on success. */
  output: string[];
  /** ASCII graph rendered after the step succeeds. */
  graph: string[];
}

/** A guided Git exercise made of ordered, validated commands. */
interface GitScenario {
  id: string;
  title: string;
  summary: string;
  initialGraph: string[];
  steps: GitStep[];
  /** Takeaway shown once every step is done. */
  takeaway: string;
}

/** A single terminal line kept per scenario. */
interface TerminalLine {
  kind: "input" | "output" | "error" | "info";
  text: string;
}

/** Progress through one Git scenario. */
interface GitProgress {
  step: number;
  history: TerminalLine[];
}

/** Builds a terminal line without repeating the literal object type. */
function toLine(kind: TerminalLine["kind"], text: string): TerminalLine {
  return { kind, text };
}

/** Case/whitespace-insensitive key so `git add .` and `GIT ADD .` both match. */
function normalizeCommand(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.;]+$/, "");
}

/** Maps a terminal line kind onto an existing `.tok-*` colour class. */
function terminalClass(kind: TerminalLine["kind"]): string | undefined {
  switch (kind) {
    case "input":
      return "tok-builtin";
    case "error":
      return "tok-keyword";
    case "info":
      return "tok-comment";
    default:
      return undefined;
  }
}

const GIT_WELCOME: TerminalLine = {
  kind: "info",
  text: "Simulated shell ready. Type the next git command (help shows the goal).",
};

/** Shared, never-mutated starting point for a scenario without progress. */
const FRESH_GIT_STATE: GitProgress = { step: 0, history: [GIT_WELCOME] };

const GIT_SCENARIOS: GitScenario[] = [
  {
    id: "git-init-commit",
    title: "Init & first commit",
    summary:
      "Create a repository, stage the working tree, and record the very first commit.",
    initialGraph: ["(empty directory — not a repository yet)"],
    steps: [
      {
        goal: "Initialize an empty Git repository in this folder.",
        accepted: ["git init"],
        output: ["Initialized empty Git repository in ~/labs/repo/.git/"],
        graph: ["(no commits yet)"],
      },
      {
        goal: "Stage every file in the working tree.",
        accepted: ["git add .", "git add -a", "git add --all"],
        output: [],
        graph: ["(no commits yet)", "staged:  app.py"],
      },
      {
        goal: 'Record the first commit with the message "initial commit".',
        accepted: ['git commit -m "initial commit"', "git commit -m 'initial commit'"],
        output: [
          "[main (root-commit) 3f9a1c2] initial commit",
          " 1 file changed, 12 insertions(+)",
        ],
        graph: ["* 3f9a1c2  initial commit  (HEAD -> main)"],
      },
    ],
    takeaway:
      "git init creates the object database and the index; git add writes blobs plus tree entries into the index; git commit freezes that index into a commit object. The index is the staging area — the commit only ever contains what you explicitly staged.",
  },
  {
    id: "git-branch-merge",
    title: "Branch & merge conflict",
    summary:
      "Branch off main, commit on the branch, then merge it back and resolve the conflict.",
    initialGraph: ["* 3f9a1c2  initial commit  (HEAD -> main)"],
    steps: [
      {
        goal: "Create and switch to a branch named feature/login.",
        accepted: ["git switch -c feature/login", "git checkout -b feature/login"],
        output: ["Switched to a new branch 'feature/login'"],
        graph: ["* 3f9a1c2  initial commit  (HEAD -> feature/login, main)"],
      },
      {
        goal: 'Commit the staged login form with the message "add login form".',
        accepted: ['git commit -m "add login form"', "git commit -m 'add login form'"],
        output: ["[feature/login b7d4e91] add login form", " 1 file changed, 8 insertions(+)"],
        graph: [
          "* b7d4e91  add login form  (HEAD -> feature/login)",
          "* 3f9a1c2  initial commit  (main)",
        ],
      },
      {
        goal: "Switch back to main.",
        accepted: ["git switch main", "git checkout main"],
        output: ["Switched to branch 'main'"],
        graph: [
          "* b7d4e91  add login form  (feature/login)",
          "* 3f9a1c2  initial commit  (HEAD -> main)",
        ],
      },
      {
        goal: "Merge feature/login into main.",
        accepted: ["git merge feature/login"],
        output: [
          "Auto-merging login.py",
          "CONFLICT (content): Merge conflict in login.py",
          "Automatic merge failed; fix conflicts and then commit the result.",
        ],
        graph: [
          "* b7d4e91  add login form  (feature/login)",
          "* 3f9a1c2  initial commit  (HEAD -> main)",
          "  merging: conflict in login.py",
        ],
      },
      {
        goal: "Mark login.py as resolved once the conflict markers are gone.",
        accepted: ["git add login.py", "git add ."],
        output: [],
        graph: [
          "* b7d4e91  add login form  (feature/login)",
          "* 3f9a1c2  initial commit  (HEAD -> main | MERGING)",
          "  staged:  login.py  (conflict resolved)",
        ],
      },
      {
        goal: 'Finish the merge with the message "merge feature/login".',
        accepted: ['git commit -m "merge feature/login"', "git merge --continue"],
        output: ["[main 6c2ab88] merge feature/login"],
        graph: [
          "*   6c2ab88  merge feature/login  (HEAD -> main)",
          "|\\",
          "| * b7d4e91  add login form  (feature/login)",
          "|/",
          "* 3f9a1c2  initial commit",
        ],
      },
    ],
    takeaway:
      "A merge commit has two parents. Git stops with conflict markers when both sides touched the same lines; resolving means editing the file, staging it (git add), and then committing so the index becomes the merge tree.",
  },
  {
    id: "git-rebase",
    title: "Interactive rebase",
    summary:
      "Rewrite the last three commits into a single, clean commit with an interactive rebase.",
    initialGraph: [
      "* 1a2b3c4  fix typo  (HEAD -> main)",
      "* c3d5f10  add footer",
      "* b7d4e91  add login form",
      "* 3f9a1c2  initial commit",
    ],
    steps: [
      {
        goal: "Start an interactive rebase over the last 3 commits.",
        accepted: ["git rebase -i head~3"],
        output: [
          "pick b7d4e91 add login form",
          "pick c3d5f10 add footer",
          "pick 1a2b3c4 fix typo",
          "",
          "# Rebase 1a2b3c4..1a2b3c4 onto 3f9a1c2",
          "# Change the two trailing picks to squash, then save and close.",
        ],
        graph: [
          "* 1a2b3c4  fix typo  (HEAD -> main, rebase in progress)",
          "* c3d5f10  add footer",
          "* b7d4e91  add login form",
          "* 3f9a1c2  initial commit",
        ],
      },
      {
        goal: "Continue the rebase after squashing the trailing commits.",
        accepted: ["git rebase --continue"],
        output: ["Successfully rebased and updated refs/heads/main."],
        graph: [
          "* 7c4e0d1  add login form and footer  (HEAD -> main)",
          "* 3f9a1c2  initial commit",
        ],
      },
      {
        goal: "Verify the rewritten history in one line per commit.",
        accepted: ["git log --oneline"],
        output: ["7c4e0d1 add login form and footer", "3f9a1c2 initial commit"],
        graph: [
          "* 7c4e0d1  add login form and footer  (HEAD -> main)",
          "* 3f9a1c2  initial commit",
        ],
      },
    ],
    takeaway:
      "Rebase replays commits onto a new base, so every replayed commit gets a new hash. Interactive rebase is the todo list driving that replay: pick keeps a commit, squash folds it into the previous one, and reword only rewrites the message.",
  },
  {
    id: "git-cherry-pick",
    title: "Cherry-pick & revert",
    summary:
      "Copy a single commit onto the release branch, then undo it with a forward revert commit.",
    initialGraph: [
      "* b7d4e91  add login form  (HEAD -> main)",
      "* 3f9a1c2  initial commit  (release)",
    ],
    steps: [
      {
        goal: "Check out the release branch.",
        accepted: ["git switch release", "git checkout release"],
        output: ["Switched to branch 'release'"],
        graph: [
          "* b7d4e91  add login form  (main)",
          "* 3f9a1c2  initial commit  (HEAD -> release)",
        ],
      },
      {
        goal: "Copy commit b7d4e91 from main onto release.",
        accepted: ["git cherry-pick b7d4e91"],
        output: [
          "[release 4a2f7c1] add login form",
          " 1 file changed, 8 insertions(+)",
        ],
        graph: [
          "* 4a2f7c1  add login form  (HEAD -> release)",
          "* 3f9a1c2  initial commit",
        ],
      },
      {
        goal: "Undo that commit safely by reverting it.",
        accepted: ["git revert 4a2f7c1"],
        output: ['[release 9c8e2d3] Revert "add login form"'],
        graph: [
          '* 9c8e2d3  Revert "add login form"  (HEAD -> release)',
          "* 4a2f7c1  add login form",
          "* 3f9a1c2  initial commit",
        ],
      },
    ],
    takeaway:
      "cherry-pick applies one commit's diff onto the current HEAD, producing a new commit with a new hash. revert never rewrites history: it records a commit that applies the inverse diff, which is why it is the safe option on a shared branch.",
  },
];

/** One pytest-style exercise: fix or pin down Python with real asserts. */
interface TestingExercise {
  id: string;
  title: string;
  summary: string;
  /** Contract lines shown as a checklist. */
  contract: string[];
  starter: string;
  hint: string;
  /** Asserts required before a run is accepted. */
  minAsserts: number;
}

const SLUG_STARTER = `def slugify(title):
    """Lowercase, trim, collapse whitespace into "-" and drop punctuation."""
    return title.lower().replace(" ", "-")


# Contract:
#   slugify("  Hello,  World! ") == "hello-world"
#   slugify("NexForge") == "nexforge"
#   slugify("") == ""
#
# 1. Add at least 3 asserts below.
# 2. Fix slugify until they pass.
`;

const CHUNK_STARTER = `def chunk(items, size):
    """Split items into consecutive lists of at most size elements."""
    return [items[i:i + size + 1] for i in range(0, len(items), size + 1)]


# Contract:
#   chunk([1, 2, 3, 4, 5], 2) == [[1, 2], [3, 4], [5]]
#   chunk([], 3) == []
#   chunk("abcd", 2) == ["ab", "cd"]
#
# Add at least 3 asserts, then fix the slice so each chunk honours size.
`;

const PORT_STARTER = `def parse_port(raw):
    """Return the port number from a string, or raise ValueError."""
    return int(raw)


# Contract:
#   parse_port("8080") == 8080
#   parse_port("1") == 1
#   parse_port("70000") raises ValueError
#   parse_port("http") raises ValueError
#
# Add at least 3 asserts (each try/except counts as one).
# int(raw) already rejects junk; add the 1..65535 range check yourself.
`;

const TESTING_EXERCISES: TestingExercise[] = [
  {
    id: "slugify",
    title: "Pin down slugify with asserts",
    summary:
      "A generator turns titles into URL slugs. The current version only swaps single spaces, so whitespace runs and punctuation leak into the slug.",
    contract: [
      'slugify("  Hello,  World! ") returns "hello-world"',
      'slugify("NexForge") returns "nexforge"',
      'slugify("") returns ""',
    ],
    starter: SLUG_STARTER,
    hint:
      "Strip everything that is not a letter, digit, space, or hyphen first, then collapse runs of spaces and hyphens into one hyphen. The stdlib `re` module handles both passes.",
    minAsserts: 3,
  },
  {
    id: "chunk",
    title: "Repair chunk() off-by-one",
    summary:
      "A pagination helper should return chunks of at most `size` items, but the slice bounds are one too wide, so every chunk overshoots and elements are visited twice.",
    contract: [
      "chunk([1, 2, 3, 4, 5], 2) returns [[1, 2], [3, 4], [5]]",
      "chunk([], 3) returns []",
      'chunk("abcd", 2) returns ["ab", "cd"]',
    ],
    starter: CHUNK_STARTER,
    hint:
      "Both the stop index and the range step must advance by `size`. Slicing past the end is safe in Python, so `items[i:i + size]` already handles the short final chunk.",
    minAsserts: 3,
  },
  {
    id: "parse-port",
    title: "Guard parse_port with exceptions",
    summary:
      "A config loader trusts whatever string the caller passes. Junk already fails on int(), but out-of-range ports slip through and only blow up much later in socket.connect.",
    contract: [
      'parse_port("8080") returns 8080',
      'parse_port("1") returns 1',
      'parse_port("70000") raises ValueError',
      'parse_port("http") raises ValueError',
    ],
    starter: PORT_STARTER,
    hint:
      "Keep int(raw) for the junk case, then add an explicit `if not 1 <= port <= 65535: raise ValueError(...)` before returning. Assert both the happy path and the raising path.",
    minAsserts: 3,
  },
];

/** One vulnerability-spotting drill with a short fix check. */
interface SecurityDrill {
  id: string;
  title: string;
  summary: string;
  vulnerable: string;
  safe: string;
  /** What an attacker does with the vulnerable version. */
  exploit: string;
  /** Why the safe version removes the hole. */
  why: string;
  question: string;
  /** Every group must match at least one keyword in the answer. */
  keywordGroups: string[][];
  answer: string;
}

const SQL_VULNERABLE = `def find_user(conn, name):
    query = f"SELECT id, name FROM users WHERE name = '{name}'"
    return conn.execute(query).fetchall()
`;

const SQL_SAFE = `def find_user(conn, name):
    query = "SELECT id, name FROM users WHERE name = ?"
    return conn.execute(query, (name,)).fetchall()
`;

const EVAL_VULNERABLE = `import pickle


def decode(blob):
    payload = pickle.loads(blob)
    return eval(payload["expr"])
`;

const EVAL_SAFE = `import ast
import json


def decode(blob):
    payload = json.loads(blob)
    if not isinstance(payload.get("expr"), str):
        raise ValueError("expr must be a string")
    return ast.literal_eval(payload["expr"])
`;

const VALIDATION_VULNERABLE = `def line_total(payload, price):
    quantity = int(payload["quantity"])
    return price * quantity
`;

const VALIDATION_SAFE = `def line_total(payload, price):
    try:
        quantity = int(payload["quantity"])
    except (TypeError, ValueError):
        raise ValueError("quantity must be an integer")
    if not 1 <= quantity <= 99:
        raise ValueError("quantity must be between 1 and 99")
    return price * quantity
`;

const SECURITY_DRILLS: SecurityDrill[] = [
  {
    id: "sql-injection",
    title: "String-built SQL query",
    summary:
      "A search filter drops the raw request value straight into an f-string and hands the result to the driver.",
    vulnerable: SQL_VULNERABLE,
    safe: SQL_SAFE,
    exploit:
      'A caller sends name = "x\' OR \'1\'=\'1" and the WHERE clause becomes always true, so the endpoint returns every row in users.',
    why:
      "The SQL text stays a constant and the value travels out-of-band as a bound parameter, so quotes inside the data can no longer terminate the string literal.",
    question:
      "Which concrete change removes the hole? Name the API or technique the driver gives you.",
    keywordGroups: [["parameter", "bind", "placeholder", "prepared"]],
    answer:
      "Use a parameterized (bound / prepared) statement: keep the SQL literal and pass the value in a separate parameter tuple so the driver escapes and transports it as data, never as SQL.",
  },
  {
    id: "eval-pickle",
    title: "eval() and pickle.loads() on request data",
    summary:
      "A webhook helper unpickles the raw request body and then evaluates an expression taken from the payload.",
    vulnerable: EVAL_VULNERABLE,
    safe: EVAL_SAFE,
    exploit:
      'blob = pickle.dumps({"expr": "__import__(\'os\').system(\'id\')"}) runs shell commands during unpickling; eval() likewise executes any expression the caller supplies.',
    why:
      "JSON only produces data, and ast.literal_eval only accepts Python literals, so neither call can reach an importer, an attribute lookup, or a function call.",
    question:
      "What must replace these two calls? Name the concrete deserializer or evaluation helper.",
    keywordGroups: [
      [
        "literal_eval",
        "json.loads",
        "json",
        "allow-list",
        "allowlist",
        "whitelist",
        "never unpickle",
        "do not unpickle",
        "trusted",
        "hmac",
        "signature",
      ],
    ],
    answer:
      "Stop deserializing untrusted bytes. pickle.loads executes arbitrary code, so accept JSON (json.loads) instead, and evaluate literals with ast.literal_eval or an explicit allow-list rather than eval().",
  },
  {
    id: "input-validation",
    title: "Unvalidated quantity from the client",
    summary:
      "Checkout multiplies the price by whatever integer the client sent, with no bounds check on the server.",
    vulnerable: VALIDATION_VULNERABLE,
    safe: VALIDATION_SAFE,
    exploit:
      'quantity = -5 produces a negative total, and quantity = 1000000 turns a single checkout into a bulk order the UI never allows.',
    why:
      "The value is parsed defensively and an explicit bound is enforced server-side, so anything outside the accepted range is rejected with an error instead of being priced.",
    question:
      "What is missing server-side? Name the check you would add.",
    keywordGroups: [
      [
        "validate",
        "validation",
        "range",
        "bound",
        "clamp",
        "1 <=",
        "positive",
        "limit",
        "check",
        "reject",
      ],
    ],
    answer:
      "Validate on the server: parse defensively (catch TypeError/ValueError), then enforce an explicit bound such as 1 <= quantity <= 99 and reject anything outside it instead of trusting the client.",
  },
];

/** Every completable lab id, in sidebar order. */
const ALL_LAB_IDS: string[] = [
  ...GIT_SCENARIOS.map((scenario) => scenario.id),
  ...TESTING_EXERCISES.map((exercise) => `testing-${exercise.id}`),
  ...SECURITY_DRILLS.map((drill) => `security-${drill.id}`),
];

const TOTAL_LABS = ALL_LAB_IDS.length;

interface DeveloperToolsProps {
  /** Indent width in spaces, mirroring the Studio settings. */
  tabSize: 2 | 4;
}

/** Developer Tools: interactive Git, pytest-style and security labs. */
export default function DeveloperTools({ tabSize }: DeveloperToolsProps) {
  const [tab, setTab] = useState<LabTab>("git");
  const [done, setDone] = useState<Record<string, boolean>>(loadDone);

  const [activeGitId, setActiveGitId] = useState(GIT_SCENARIOS[0].id);
  const [gitStates, setGitStates] = useState<Record<string, GitProgress>>({});
  const [gitInput, setGitInput] = useState("");
  const gitInputRef = useRef<HTMLInputElement | null>(null);
  const terminalEndRef = useRef<HTMLDivElement | null>(null);

  const [activeTestId, setActiveTestId] = useState(TESTING_EXERCISES[0].id);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [testResult, setTestResult] = useState<TestCaseResultDto | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [runningTest, setRunningTest] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);

  const [activeDrillId, setActiveDrillId] = useState(SECURITY_DRILLS[0].id);
  const [drillView, setDrillView] = useState<"vulnerable" | "safe">("vulnerable");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [checkError, setCheckError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const gitScenario =
    GIT_SCENARIOS.find((scenario) => scenario.id === activeGitId) ?? GIT_SCENARIOS[0];
  const gitState = gitStates[gitScenario.id] ?? FRESH_GIT_STATE;
  const gitStep = gitScenario.steps[gitState.step];
  const gitGraph = (
    gitState.step === 0
      ? gitScenario.initialGraph
      : gitScenario.steps[Math.min(gitState.step, gitScenario.steps.length) - 1].graph
  ).join("\n");
  const gitCompleted = GIT_SCENARIOS.filter((scenario) => done[scenario.id]).length;

  const exercise =
    TESTING_EXERCISES.find((entry) => entry.id === activeTestId) ?? TESTING_EXERCISES[0];
  const source = drafts[exercise.id] ?? exercise.starter;
  const assertCount = source.match(/\bassert\b/g)?.length ?? 0;
  const testingCompleted = TESTING_EXERCISES.filter((entry) =>
    done[`testing-${entry.id}`],
  ).length;

  const drill =
    SECURITY_DRILLS.find((entry) => entry.id === activeDrillId) ?? SECURITY_DRILLS[0];
  const drillDone = Boolean(done[`security-${drill.id}`]);
  const securityCompleted = SECURITY_DRILLS.filter((entry) =>
    done[`security-${entry.id}`],
  ).length;

  const completedCount = ALL_LAB_IDS.filter((id) => done[id]).length;
  const completedPct = Math.round((completedCount / TOTAL_LABS) * 100);

  useEffect(() => {
    persistDone(done);
  }, [done]);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeGitId, gitState.history.length]);

  function markDone(id: string) {
    setDone((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  }

  function submitGit(raw: string) {
    const command = raw.trim();
    if (command === "") return;

    const scenario = gitScenario;
    const state = gitStates[scenario.id] ?? FRESH_GIT_STATE;
    const normalized = normalizeCommand(command);
    const step = scenario.steps[state.step];
    const withInput = [...state.history, toLine("input", `$ ${command}`)];

    if (normalized === "clear") {
      setGitStates((prev) => ({
        ...prev,
        [scenario.id]: { step: state.step, history: [] },
      }));
      setGitInput("");
      return;
    }

    if (normalized === "help") {
      const hint = step ? `Goal: ${step.goal}` : COMPLETE_MESSAGE;
      setGitStates((prev) => ({
        ...prev,
        [scenario.id]: { step: state.step, history: [...withInput, toLine("info", hint)] },
      }));
      setGitInput("");
      return;
    }

    if (!step) {
      setGitStates((prev) => ({
        ...prev,
        [scenario.id]: {
          step: state.step,
          history: [...withInput, toLine("info", COMPLETE_MESSAGE)],
        },
      }));
      setGitInput("");
      return;
    }

    const matched = step.accepted.some(
      (accepted) => normalizeCommand(accepted) === normalized,
    );

    if (matched) {
      const nextStep = state.step + 1;
      const history = [
        ...withInput,
        ...step.output.map((text) => toLine("output", text)),
      ];
      setGitStates((prev) => ({ ...prev, [scenario.id]: { step: nextStep, history } }));
      if (nextStep >= scenario.steps.length) {
        markDone(scenario.id);
      }
    } else {
      setGitStates((prev) => ({
        ...prev,
        [scenario.id]: {
          step: state.step,
          history: [
            ...withInput,
            toLine("error", `Not the expected command. Goal: ${step.goal}`),
          ],
        },
      }));
    }

    setGitInput("");
    window.requestAnimationFrame(() => gitInputRef.current?.focus());
  }

  function resetGitScenario() {
    setGitStates((prev) => {
      const next = { ...prev };
      delete next[gitScenario.id];
      return next;
    });
    setGitInput("");
  }

  function selectExercise(id: string) {
    setActiveTestId(id);
    setTestResult(null);
    setTestError(null);
    setHintOpen(false);
  }

  function updateDraft(next: string) {
    setDrafts((prev) => ({ ...prev, [exercise.id]: next }));
  }

  function resetDraft() {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[exercise.id];
      return next;
    });
    setTestResult(null);
    setTestError(null);
  }

  async function runExercise() {
    if (runningTest) return;
    if (assertCount < exercise.minAsserts) {
      setTestResult(null);
      setTestError(
        `Add at least ${exercise.minAsserts} assert statements before running — a run without asserts proves nothing.`,
      );
      return;
    }

    setRunningTest(true);
    setTestError(null);
    setTestResult(null);

    try {
      const dto = await invoke<TestCaseResultDto>("run_custom_stdin", {
        source,
        stdin: "",
      });
      setTestResult(dto);
      if (dto.passed) {
        markDone(`testing-${exercise.id}`);
      }
    } catch (err) {
      setTestError(typeof err === "string" ? err : String(err));
    } finally {
      setRunningTest(false);
    }
  }

  function handleEditorKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Tab") {
      event.preventDefault();
      const element = event.currentTarget;
      const start = element.selectionStart;
      const end = element.selectionEnd;
      const indent = " ".repeat(tabSize);
      updateDraft(`${source.slice(0, start)}${indent}${source.slice(end)}`);
      window.requestAnimationFrame(() => {
        element.selectionStart = start + indent.length;
        element.selectionEnd = start + indent.length;
      });
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void runExercise();
    }
  }

  function selectDrill(id: string) {
    setActiveDrillId(id);
    setDrillView("vulnerable");
    setCheckError(null);
  }

  function checkDrill() {
    const answer = (answers[drill.id] ?? "").trim().toLowerCase();
    if (answer.length < 3) {
      setCheckError("Type the concrete fix before checking.");
      return;
    }

    const matched = drill.keywordGroups.every((group) =>
      group.some((keyword) => answer.includes(keyword)),
    );

    if (!matched) {
      setCheckError("Not quite — name the API, technique, or check that closes the hole.");
      return;
    }

    setCheckError(null);
    setRevealed((prev) => ({ ...prev, [drill.id]: true }));
    markDone(`security-${drill.id}`);
  }

  return (
    <div className="nf-practice">
      <div className="nf-subtoolbar">
        <div className="nf-segmented" role="tablist" aria-label="Developer tools labs">
          {LAB_TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              className={`nf-segment ${tab === entry.id ? "active" : ""}`}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <span className="nf-subtoolbar-spacer" />
        <span className="nf-reader-loc-bar" aria-hidden="true">
          <span style={{ width: `${completedPct}%` }} />
        </span>
        <span className="nf-tag nf-tag-easy">
          {completedCount} / {TOTAL_LABS} labs completed
        </span>
      </div>

      <div className="nf-arena">
        {tab === "git" && (
          <>
            <aside className="nf-arena-list" aria-label="Git scenarios">
              <div className="nf-arena-list-head">
                <span>Git Lab</span>
                <span className="nf-mono">
                  {gitCompleted}/{GIT_SCENARIOS.length}
                </span>
              </div>

              {GIT_SCENARIOS.map((scenario) => {
                const complete = Boolean(done[scenario.id]);
                const position = gitStates[scenario.id]?.step ?? 0;
                return (
                  <button
                    key={scenario.id}
                    type="button"
                    className={`nf-arena-item ${scenario.id === gitScenario.id ? "active" : ""}`}
                    onClick={() => setActiveGitId(scenario.id)}
                    aria-current={scenario.id === gitScenario.id ? "true" : undefined}
                  >
                    <span className="nf-arena-item-top">
                      <span className="nf-arena-item-title">{scenario.title}</span>
                      <span className="nf-academy-check">{complete ? "✓" : ""}</span>
                    </span>
                    <span className="nf-arena-meta">
                      <span className="nf-bug nf-bug-logic">Git</span>
                      <span>
                        {complete
                          ? "Done"
                          : `Step ${Math.min(position + 1, scenario.steps.length)}/${scenario.steps.length}`}
                      </span>
                    </span>
                  </button>
                );
              })}
            </aside>

            <section className="nf-arena-reader" aria-label="Git simulator">
              <header className="nf-arena-head">
                <div>
                  <h1>{gitScenario.title}</h1>
                  <div className="nf-arena-meta">
                    <span className="nf-bug nf-bug-logic">Git</span>
                    <span className="nf-mono">
                      step {Math.min(gitState.step + 1, gitScenario.steps.length)} /{" "}
                      {gitScenario.steps.length}
                    </span>
                  </div>
                </div>
                <div className="nf-arena-actions">
                  <button
                    className="nf-reset"
                    type="button"
                    onClick={resetGitScenario}
                    disabled={gitState.step === 0}
                  >
                    Reset scenario
                  </button>
                </div>
              </header>

              <p className="nf-academy-p">{gitScenario.summary}</p>

              <div className="nf-arena-callout">
                <span className="nf-arena-callout-title">Current goal</span>
                <p>{gitStep ? gitStep.goal : COMPLETE_MESSAGE}</p>
              </div>

              <div className="nf-io-grid">
                <div className="nf-io">
                  <div className="nf-io-label">simulated shell</div>
                  <pre className="nf-arena-output">
                    {gitState.history.length === 0
                      ? " "
                      : gitState.history.map((line, position) => (
                          <div key={position} className={terminalClass(line.kind)}>
                            {line.text === "" ? "\u00a0" : line.text}
                          </div>
                        ))}
                  </pre>
                  <div ref={terminalEndRef} />
                </div>
                <div className="nf-io">
                  <div className="nf-io-label">commit graph</div>
                  <pre className="nf-academy-expected">{gitGraph}</pre>
                </div>
              </div>

              <form
                className="nf-arena-actions"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitGit(gitInput);
                }}
              >
                <input
                  ref={gitInputRef}
                  className="nf-input"
                  style={{ flex: "1 1 320px" }}
                  value={gitInput}
                  onChange={(event) => setGitInput(event.target.value)}
                  placeholder="git …"
                  aria-label="Git command"
                  spellCheck={false}
                  autoComplete="off"
                />
                <button className="nf-run" type="submit">
                  Run
                </button>
              </form>

              <p className="nf-arena-note">
                Type <kbd>help</kbd> for the current goal or <kbd>clear</kbd> to wipe the
                terminal.
              </p>

              {gitState.step >= gitScenario.steps.length && (
                <article className="nf-arena-postmortem">
                  <h3>Takeaway</h3>
                  <p>{gitScenario.takeaway}</p>
                </article>
              )}
            </section>
          </>
        )}

        {tab === "testing" && (
          <>
            <aside className="nf-arena-list" aria-label="Testing exercises">
              <div className="nf-arena-list-head">
                <span>Testing Lab</span>
                <span className="nf-mono">
                  {testingCompleted}/{TESTING_EXERCISES.length}
                </span>
              </div>

              {TESTING_EXERCISES.map((entry) => {
                const complete = Boolean(done[`testing-${entry.id}`]);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={`nf-arena-item ${entry.id === exercise.id ? "active" : ""}`}
                    onClick={() => selectExercise(entry.id)}
                    aria-current={entry.id === exercise.id ? "true" : undefined}
                  >
                    <span className="nf-arena-item-top">
                      <span className="nf-arena-item-title">{entry.title}</span>
                      <span className="nf-academy-check">{complete ? "✓" : ""}</span>
                    </span>
                    <span className="nf-arena-meta">
                      <span className="nf-bug nf-bug-boundary">pytest</span>
                      <span>{complete ? "Green" : "Red"}</span>
                    </span>
                  </button>
                );
              })}
            </aside>

            <section className="nf-arena-reader" aria-label="Testing exercise">
              <header className="nf-arena-head">
                <div>
                  <h1>{exercise.title}</h1>
                  <div className="nf-arena-meta">
                    <span className="nf-bug nf-bug-boundary">pytest</span>
                    <span>min {exercise.minAsserts} asserts</span>
                  </div>
                </div>
                <div className="nf-arena-actions">
                  <button
                    className="nf-reset"
                    type="button"
                    onClick={resetDraft}
                    disabled={runningTest}
                  >
                    Reset starter
                  </button>
                  <button
                    className="nf-run"
                    type="button"
                    onClick={() => void runExercise()}
                    disabled={runningTest}
                  >
                    {runningTest ? "Running..." : "Run tests"}
                  </button>
                </div>
              </header>

              <p className="nf-academy-p">{exercise.summary}</p>

              <div className="nf-arena-callout">
                <span className="nf-arena-callout-title">Contract to pin down</span>
                <ul className="nf-placeholder-list">
                  {exercise.contract.map((line) => (
                    <li key={line}>
                      <code className="nf-inline-code">{line}</code>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="nf-arena-actions">
                <button
                  className="nf-hint-toggle"
                  type="button"
                  onClick={() => setHintOpen((open) => !open)}
                  aria-expanded={hintOpen}
                >
                  {hintOpen ? "Hide hint" : "Show hint"}
                </button>
                <span className="nf-muted nf-home-note">
                  {assertCount} assert{assertCount === 1 ? "" : "s"} in the editor
                </span>
              </div>

              {hintOpen && <p className="nf-hint">{exercise.hint}</p>}

              <textarea
                className="nf-input nf-arena-editor"
                style={{
                  fontFamily: "inherit",
                  lineHeight: 1.5,
                  whiteSpace: "pre",
                  resize: "vertical",
                }}
                value={source}
                onChange={(event) => updateDraft(event.target.value)}
                onKeyDown={handleEditorKey}
                spellCheck={false}
                wrap="off"
                aria-label="Python tests and implementation"
              />

              <p className="nf-arena-note">
                Your file runs as one script through the local Python executor.{" "}
                <kbd>Ctrl</kbd> + <kbd>Enter</kbd> runs it; <kbd>Tab</kbd> indents.
              </p>

              {testError && (
                <div className="nf-error">
                  <strong>Error:</strong> {testError}
                </div>
              )}

              {testResult && (
                <div
                  className={`nf-scratch-result ${testResult.passed ? "pass" : "fail"}`}
                  role="status"
                  aria-live="polite"
                >
                  <div className="nf-stats">
                    <span>
                      <strong>
                        {testResult.passed ? "All asserts passed" : "Asserts failed"}
                      </strong>
                    </span>
                    <span>Exit: {testResult.exit_code ?? "killed"}</span>
                    <span>Time: {testResult.duration_ms}ms</span>
                  </div>
                  {testResult.actual_stdout.trim() !== "" && (
                    <pre className="nf-arena-output">
                      {testResult.actual_stdout.trimEnd()}
                    </pre>
                  )}
                  {testResult.stderr.trim() !== "" && (
                    <pre className="nf-arena-output nf-stderr">
                      {testResult.stderr.trimEnd()}
                    </pre>
                  )}
                </div>
              )}
            </section>
          </>
        )}

        {tab === "security" && (
          <>
            <aside className="nf-arena-list" aria-label="Security drills">
              <div className="nf-arena-list-head">
                <span>Security Lab</span>
                <span className="nf-mono">
                  {securityCompleted}/{SECURITY_DRILLS.length}
                </span>
              </div>

              {SECURITY_DRILLS.map((entry) => {
                const complete = Boolean(done[`security-${entry.id}`]);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={`nf-arena-item ${entry.id === drill.id ? "active" : ""}`}
                    onClick={() => selectDrill(entry.id)}
                    aria-current={entry.id === drill.id ? "true" : undefined}
                  >
                    <span className="nf-arena-item-top">
                      <span className="nf-arena-item-title">{entry.title}</span>
                      <span className="nf-academy-check">{complete ? "✓" : ""}</span>
                    </span>
                    <span className="nf-arena-meta">
                      <span className="nf-bug nf-bug-memory">Security</span>
                      <span>{complete ? "Patched" : "Vulnerable"}</span>
                    </span>
                  </button>
                );
              })}
            </aside>

            <section className="nf-arena-reader" aria-label="Security drill">
              <header className="nf-arena-head">
                <div>
                  <h1>{drill.title}</h1>
                  <div className="nf-arena-meta">
                    <span className="nf-bug nf-bug-memory">Security</span>
                    <span className="nf-mono">{drill.id}</span>
                  </div>
                </div>
                <div className="nf-segmented" role="group" aria-label="Code version">
                  <button
                    type="button"
                    className={`nf-segment ${drillView === "vulnerable" ? "active" : ""}`}
                    onClick={() => setDrillView("vulnerable")}
                    aria-pressed={drillView === "vulnerable"}
                  >
                    Vulnerable
                  </button>
                  <button
                    type="button"
                    className={`nf-segment ${drillView === "safe" ? "active" : ""}`}
                    onClick={() => setDrillView("safe")}
                    aria-pressed={drillView === "safe"}
                  >
                    Safe
                  </button>
                </div>
              </header>

              <p className="nf-academy-p">{drill.summary}</p>

              <pre className="nf-arena-output">
                {drillView === "vulnerable" ? drill.vulnerable : drill.safe}
              </pre>

              <div className="nf-arena-callout">
                <span className="nf-arena-callout-title">
                  {drillView === "vulnerable" ? "How it is exploited" : "Why this is safe"}
                </span>
                <p>{drillView === "vulnerable" ? drill.exploit : drill.why}</p>
              </div>

              <div className="nf-field">
                <span className="nf-field-label">Fix check</span>
                <p className="nf-academy-p">{drill.question}</p>
                <input
                  className="nf-input"
                  value={answers[drill.id] ?? ""}
                  onChange={(event) =>
                    setAnswers((prev) => ({ ...prev, [drill.id]: event.target.value }))
                  }
                  placeholder="Name the API or technique that removes the hole"
                  aria-label="Your fix"
                  spellCheck={false}
                />
              </div>

              <div className="nf-arena-actions">
                <button className="nf-run" type="button" onClick={checkDrill}>
                  Check fix
                </button>
                <button
                  className="nf-topbar-btn"
                  type="button"
                  onClick={() =>
                    setRevealed((prev) => ({ ...prev, [drill.id]: !prev[drill.id] }))
                  }
                >
                  {revealed[drill.id] ? "Hide answer" : "Show answer"}
                </button>
                {drillDone && <span className="nf-bug nf-bug-closure">Patched</span>}
              </div>

              {checkError && (
                <div className="nf-error">
                  <strong>Not yet:</strong> {checkError}
                </div>
              )}

              {revealed[drill.id] && (
                <article className="nf-arena-postmortem">
                  <h3>Model answer</h3>
                  <p>{drill.answer}</p>
                  <p className="nf-muted">{drill.why}</p>
                </article>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
