import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type UIEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import type { TestCaseResultDto } from "../types";

/** Failure family, used for the coloured bug tag. */
type BugType = "Memory" | "Logic" | "Boundary" | "Closure";

/** One bug-hunting incident handed to the learner. */
interface ArenaChallenge {
  /** Stable identifier; also the completion key in local storage. */
  id: string;
  /** Incident headline shown in the sidebar. */
  title: string;
  /** Failure family. */
  bugType: BugType;
  /** The buggy production module the learner repairs. */
  brokenCode: string;
  /** What the incident channel actually saw in production. */
  symptom: string;
  /** Nudge shown on demand. */
  hint: string;
  /** Python assertions appended to the learner's module before it runs. */
  testHarness: string;
  /** Dry senior-engineer write-up unlocked once the harness passes. */
  postmortem: string;
}

/** Local storage key holding the ids of squashed challenges. */
const DONE_STORAGE_KEY = "nexforge_arena_done_v1";

const ARENA_CHALLENGES: ArenaChallenge[] = [
  {
    id: "bug-shared-default-bucket",
    title: "Restock buckets leak between calls",
    bugType: "Memory",
    brokenCode: `# warehouse.py - helper behind the restock endpoint
#
# Contract: append "item" to "bucket" in place, then return that bucket.
# A call that omits "bucket" must get a fresh list of its own.
#
# Incident log:
#     add_item("gloves")   -> ['gloves']
#     add_item("helmet")   -> ['gloves', 'helmet']   # expected ['helmet']
def add_item(item, bucket=[]):
    bucket.append(item)
    return bucket
`,
    symptom:
      "The first shipment of the day returns one item, but by the evening the endpoint returns the whole day's history. Two consecutive calls share state even though nothing is cached between them.",
    hint:
      "Default arguments are evaluated once, when the def statement runs, and the resulting object is bound to the function object. Use a None sentinel and allocate the list inside the body.",
    testHarness: `first = add_item("gloves")
assert first == ["gloves"], "first call returned " + repr(first)

second = add_item("helmet")
assert second == ["helmet"], "second call leaked history: " + repr(second)
assert first == ["gloves"], "an earlier bucket was mutated later: " + repr(first)

custom = []
add_item("bolt", custom)
add_item("nut", custom)
assert custom == ["bolt", "nut"], "an explicit bucket must be filled in place: " + repr(custom)
`,
    postmortem:
      "A def statement executes once: the default list is built at import time and stored in add_item.__defaults__, so every call that omits bucket binds the same list object. Use bucket=None as the sentinel, allocate the list in the body, and rely on the fact that no caller can meaningfully pass None. The same rule covers mutable class attributes, dataclass and Pydantic defaults, and module-level caches.",
  },
  {
    id: "bug-aliased-rows",
    title: "One seat blocks a whole column",
    bugType: "Memory",
    brokenCode: `# seating.py - builds the seating map for the hall planner
def make_grid(rows, cols):
    """Return a rows x cols grid of zeros."""
    return [[0] * cols] * rows
`,
    symptom:
      "Blocking a single seat marks the same column in every row. Security flagged that reserving seat A1 froze the first column of the whole hall map.",
    hint:
      "The inner [0] * cols builds one row; the outer * rows repeats that same row object. Build each row separately.",
    testHarness: `grid = make_grid(3, 4)
assert grid == [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], "wrong shape: " + repr(grid)
assert grid[0] is not grid[1], "rows must be distinct list objects"
assert grid[1] is not grid[2], "rows must be distinct list objects"

grid[0][0] = 7
assert grid[0][0] == 7, "write to row 0 did not stick"
assert grid[1][0] == 0, "row 1 aliased row 0: " + repr(grid)
assert grid[2][0] == 0, "row 2 aliased row 0: " + repr(grid)

grid[2][3] = 9
assert grid[0][3] == 0, "column write leaked into row 0: " + repr(grid)
assert grid[1][3] == 0, "column write leaked into row 1: " + repr(grid)
assert grid[2][3] == 9, "write to row 2 did not stick"
`,
    postmortem:
      "Star repetition copies references, not values. [0] * cols is safe because ints are immutable, but [[0] * cols] * rows stores row references to a single list, so every write is visible from all rows. A comprehension over the outer dimension gives each row its own object. This is the same aliasing hazard as dict.copy() versus copy.deepcopy(), and it is why in-place grid mutation needs an explicit row factory.",
  },
  {
    id: "bug-binary-search-stall",
    title: "Rank lookup hangs the standings worker",
    bugType: "Boundary",
    brokenCode: `# leaderboard.py - rank lookup for the standings table
def binary_search(items, target):
    """Return the index of target in the sorted list, or -1."""
    lo, hi = 0, len(items) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if items[mid] < target:
            lo = mid
        elif items[mid] > target:
            hi = mid
        else:
            return mid
    return -1
`,
    symptom:
      "Searching for a rank larger than every stored value hangs the standings worker until the request is killed. Small ranks return instantly, so the smoke tests never caught it.",
    hint:
      "When items[mid] < target the new window must exclude mid. Assigning lo = mid leaves the window unchanged whenever mid == lo, so the loop never terminates.",
    testHarness: `import threading


def run_with_timeout(seconds, fn, *args):
    """Call fn(*args) off-thread so a non-terminating loop fails fast."""
    box = {}

    def worker():
        try:
            box["value"] = fn(*args)
        except BaseException as exc:
            box["error"] = exc

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()
    thread.join(seconds)
    if thread.is_alive():
        raise AssertionError(
            fn.__name__ + " did not return within " + str(seconds) + "s: the search window never shrinks"
        )
    if "error" in box:
        raise box["error"]
    return box["value"]


assert run_with_timeout(1.0, binary_search, [2, 4, 6, 8], 6) == 2, "middle element not found"
assert run_with_timeout(1.0, binary_search, [2, 4, 6, 8], 2) == 0, "first element not found"
assert run_with_timeout(1.0, binary_search, [2, 4, 6, 8], 8) == 3, "last element not found"
assert run_with_timeout(1.0, binary_search, [2, 4, 6, 8, 10, 12], 9) == -1, "absent value must return -1"
assert run_with_timeout(1.0, binary_search, [], 5) == -1, "empty input must return -1"
assert run_with_timeout(1.0, binary_search, [7], 7) == 0, "single element must be found"
`,
    postmortem:
      "A binary search must shrink the window on every iteration. With lo = mid the window is unchanged whenever mid == lo, which happens as soon as hi - lo == 1, so the loop spins forever. The invariant is lo <= answer <= hi: lo = mid + 1 and hi = mid - 1 both remove mid, and O(log n) termination follows. The same off-by-one shows up in merge-sort split points and sliding-window bounds.",
  },
  {
    id: "bug-remove-while-iterating",
    title: "Negative samples survive the clean-up",
    bugType: "Logic",
    brokenCode: `# analytics.py - cleans the daily sensor samples
def drop_negatives(samples):
    """Remove negative readings from the list, in place."""
    for value in samples:
        if value < 0:
            samples.remove(value)
    return samples
`,
    symptom:
      "Two negative readings in a row survive the daily clean-up. The dashboard keeps showing a negative temperature that the job claims to have removed.",
    hint:
      "list.remove() shifts every element after the removed index left, while the loop keeps advancing. Iterate over a copy, or rebuild the list with a comprehension.",
    testHarness: `assert drop_negatives([-1, -2, 3]) == [3], "consecutive negatives survived"
assert drop_negatives([-4, 5, -6, 7]) == [5, 7], "order or values changed"
assert drop_negatives([-9]) == [], "single negative must be removed"
assert drop_negatives([]) == [], "empty input must stay empty"
assert drop_negatives([1, 2, 3]) == [1, 2, 3], "positives must survive"
assert drop_negatives([2, -3, -4, -5]) == [2], "a run of negatives must be fully removed"
`,
    postmortem:
      "Mutating a list while iterating invalidates the iterator's implicit index: removing index i shifts i+1 into i, so the next iteration reads i+1 and skips one element. Iterate over samples[:] if in-place removal is genuinely required, or prefer [value for value in samples if value >= 0], which states the result instead of the mutation. Dict mutation during iteration is the same hazard, except CPython raises RuntimeError instead of silently skipping.",
  },
  {
    id: "bug-late-binding-closures",
    title: "Every difficulty level scores the same",
    bugType: "Closure",
    brokenCode: `# rules.py - builds the per-level scoring callbacks
def make_multipliers():
    """Return five callbacks; callback n multiplies its argument by n."""
    return [lambda value: value * index for index in range(5)]
`,
    symptom:
      "A level-1 answer and a level-5 answer are both multiplied by 5, so easy questions outrank hard ones in the standings.",
    hint:
      "All five lambdas close over the same cell: the comprehension variable index. Bind the value at definition time with a default argument or an inner factory function.",
    testHarness: `callbacks = make_multipliers()
assert len(callbacks) == 5, "expected exactly five callbacks"

scored = [callback(10) for callback in callbacks]
assert scored == [0, 10, 20, 30, 40], "callbacks share the loop variable: " + repr(scored)
assert callbacks[1](3) == 3, "callback 1 must multiply by 1"
assert callbacks[4](3) == 12, "callback 4 must multiply by 4"
`,
    postmortem:
      "A closure captures the variable, not the value, and all five lambdas share the single index cell owned by the enclosing scope. Binding happens at call time, after the comprehension has finished, so every callback reads 4. Binding index as a default argument (index=index) or building each function through an inner factory snapshots the value into the function object. The same trap applies to loop variables in event handlers and to callbacks appended to a list inside a for loop.",
  },
];

type TokenKind = "plain" | "comment" | "string" | "keyword" | "builtin" | "number";

interface Token {
  kind: TokenKind;
  text: string;
}

const PY_KEYWORDS = new Set([
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "False",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "None",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "True",
  "try",
  "while",
  "with",
  "yield",
]);

const PY_BUILTINS = new Set([
  "abs",
  "all",
  "any",
  "bool",
  "dict",
  "enumerate",
  "float",
  "id",
  "int",
  "isinstance",
  "len",
  "list",
  "max",
  "min",
  "print",
  "range",
  "repr",
  "reversed",
  "set",
  "sorted",
  "str",
  "sum",
  "tuple",
  "zip",
]);

const NUMBER_PATTERN =
  /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/;

/** Minimal Python tokenizer so the editor overlay reuses the `.tok-*` palette. */
function tokenizePython(source: string): Token[] {
  const tokens: Token[] = [];
  let plain = "";
  let i = 0;

  const flushPlain = () => {
    if (plain.length > 0) {
      tokens.push({ kind: "plain", text: plain });
      plain = "";
    }
  };

  while (i < source.length) {
    const ch = source.charAt(i);

    if (ch === "#") {
      flushPlain();
      let end = i;
      while (end < source.length && source.charAt(end) !== "\n") end += 1;
      tokens.push({ kind: "comment", text: source.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === '"' || ch === "'") {
      flushPlain();
      const triple = source.startsWith(ch.repeat(3), i);
      const delimiter = triple ? ch.repeat(3) : ch;
      let end = i + delimiter.length;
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
      tokens.push({ kind: "string", text: source.slice(i, end) });
      i = end;
      continue;
    }

    if (ch >= "0" && ch <= "9") {
      const match = NUMBER_PATTERN.exec(source.slice(i));
      if (match) {
        flushPlain();
        tokens.push({ kind: "number", text: match[0] });
        i += match[0].length;
        continue;
      }
    }

    if (/[A-Za-z_]/.test(ch)) {
      flushPlain();
      let end = i;
      while (end < source.length && /[A-Za-z0-9_]/.test(source.charAt(end))) end += 1;
      const word = source.slice(i, end);
      const kind: TokenKind = PY_KEYWORDS.has(word)
        ? "keyword"
        : PY_BUILTINS.has(word)
          ? "builtin"
          : "plain";
      tokens.push({ kind, text: word });
      i = end;
      continue;
    }

    plain += ch;
    i += 1;
  }

  flushPlain();
  return tokens;
}

/** Renders highlighted nodes for the `.editor-highlight` overlay. */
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

/** CSS tag class for a bug family, e.g. `nf-bug nf-bug-memory`. */
function bugClass(bugType: BugType): string {
  return `nf-bug nf-bug-${bugType.toLowerCase()}`;
}

/** Reads squashed challenge ids, dropping anything that is not a string. */
function loadDone(): string[] {
  try {
    const raw = window.localStorage.getItem(DONE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === "string");
  } catch {
    return [];
  }
}

interface EngineeringArenaProps {
  /** Indent width in spaces, mirroring the Studio settings. */
  tabSize: 2 | 4;
}

/** Bug Hunter mode: repair a broken Python module until its harness passes. */
export default function EngineeringArena({ tabSize }: EngineeringArenaProps) {
  const [activeId, setActiveId] = useState<string>(ARENA_CHALLENGES[0].id);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string[]>(loadDone);
  const [result, setResult] = useState<TestCaseResultDto | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);
  const [harnessOpen, setHarnessOpen] = useState(false);
  const highlightRef = useRef<HTMLPreElement | null>(null);

  const active = useMemo(
    () => ARENA_CHALLENGES.find((challenge) => challenge.id === activeId) ?? ARENA_CHALLENGES[0],
    [activeId],
  );
  const source = drafts[active.id] ?? active.brokenCode;
  const highlighted = useMemo(() => highlightPython(source), [source]);
  const indent = " ".repeat(tabSize);
  const solved = done.includes(active.id);
  const completed = ARENA_CHALLENGES.filter((challenge) => done.includes(challenge.id)).length;
  const progressPct = Math.round((completed / ARENA_CHALLENGES.length) * 100);

  useEffect(() => {
    try {
      window.localStorage.setItem(DONE_STORAGE_KEY, JSON.stringify(done));
    } catch {
      // Storage may be unavailable; squashes still count for this session.
    }
  }, [done]);

  const runFix = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setRunError(null);
    setResult(null);

    // The hidden harness is appended to the module and both run as one script,
    // so any AssertionError surfaces in stderr with a normal traceback.
    const program = `${source.replace(/\s+$/, "")}\n\n${active.testHarness.trim()}\n`;

    try {
      const dto = await invoke<TestCaseResultDto>("run_custom_stdin", {
        source: program,
        stdin: "",
      });
      setResult(dto);
      if (dto.passed) {
        setDone((prev) => (prev.includes(active.id) ? prev : [...prev, active.id]));
      }
    } catch (err) {
      setRunError(typeof err === "string" ? err : String(err));
    } finally {
      setRunning(false);
    }
  }, [active, running, source]);

  function selectChallenge(id: string) {
    setActiveId(id);
    setResult(null);
    setRunError(null);
    setHintOpen(false);
    setHarnessOpen(false);
  }

  function updateSource(next: string) {
    setDrafts((prev) => ({ ...prev, [active.id]: next }));
  }

  function resetStarter() {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[active.id];
      return next;
    });
    setResult(null);
    setRunError(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Tab") {
      event.preventDefault();
      const element = event.currentTarget;
      const start = element.selectionStart;
      const end = element.selectionEnd;
      updateSource(`${source.slice(0, start)}${indent}${source.slice(end)}`);
      window.requestAnimationFrame(() => {
        element.selectionStart = start + indent.length;
        element.selectionEnd = start + indent.length;
      });
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void runFix();
    }
  }

  function syncScroll(event: UIEvent<HTMLTextAreaElement>) {
    const overlay = highlightRef.current;
    if (!overlay) return;
    overlay.scrollTop = event.currentTarget.scrollTop;
    overlay.scrollLeft = event.currentTarget.scrollLeft;
  }

  return (
    <div className="nf-arena">
      <aside className="nf-arena-list" aria-label="Bug hunting challenges">
        <div className="nf-arena-list-head">
          <span>Bug Hunter</span>
          <span className="nf-mono">
            {completed}/{ARENA_CHALLENGES.length}
          </span>
        </div>

        <div
          className="nf-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={ARENA_CHALLENGES.length}
          aria-valuenow={completed}
          aria-label="Squashed challenges"
        >
          <div className="nf-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        {ARENA_CHALLENGES.map((challenge) => {
          const isDone = done.includes(challenge.id);
          return (
            <button
              key={challenge.id}
              type="button"
              className={`nf-arena-item ${challenge.id === active.id ? "active" : ""}`}
              onClick={() => selectChallenge(challenge.id)}
              aria-current={challenge.id === active.id ? "true" : undefined}
            >
              <span className="nf-arena-item-top">
                <span className="nf-arena-item-title">{challenge.title}</span>
                <span className="nf-academy-check">{isDone ? "✓" : ""}</span>
              </span>
              <span className="nf-arena-meta">
                <span className={bugClass(challenge.bugType)}>{challenge.bugType}</span>
                <span>{isDone ? "Squashed" : "Open"}</span>
              </span>
            </button>
          );
        })}
      </aside>

      <section className="nf-arena-reader" aria-label="Bug hunting workspace">
        <header className="nf-arena-head">
          <div>
            <h1>{active.title}</h1>
            <div className="nf-arena-meta">
              <span className={bugClass(active.bugType)}>{active.bugType}</span>
              <span className="nf-mono">{active.id}</span>
            </div>
          </div>
          <div className="nf-arena-actions">
            <button className="nf-reset" type="button" onClick={resetStarter} disabled={running}>
              Reset starter
            </button>
            <button className="nf-run" type="button" onClick={() => void runFix()} disabled={running}>
              {running ? "Running..." : "Run fix"}
            </button>
          </div>
        </header>

        <div className="nf-arena-callout">
          <span className="nf-arena-callout-title">Production symptom</span>
          <p>{active.symptom}</p>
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
          <button
            className="nf-hint-toggle"
            type="button"
            onClick={() => setHarnessOpen((open) => !open)}
            aria-expanded={harnessOpen}
          >
            {harnessOpen ? "Hide test harness" : "Show test harness"}
          </button>
          {solved && <span className="nf-bug nf-bug-closure">Squashed</span>}
        </div>

        {hintOpen && <p className="nf-hint">{active.hint}</p>}
        {harnessOpen && <pre className="nf-arena-output">{active.testHarness.trim()}</pre>}

        <div className="nf-editor-box nf-arena-editor">
          <div className="nf-editor-stack">
            <pre className="editor-highlight" ref={highlightRef} aria-hidden="true">
              {highlighted}
            </pre>
            <textarea
              className="nf-editor-textarea"
              value={source}
              onChange={(event) => updateSource(event.target.value)}
              onKeyDown={handleKeyDown}
              onScroll={syncScroll}
              spellCheck={false}
              wrap="off"
              aria-label="Repaired Python source"
            />
          </div>
        </div>

        <p className="nf-arena-note">
          The hidden harness is appended to your module before it runs. <kbd>Ctrl</kbd> +{" "}
          <kbd>Enter</kbd> runs the fix; <kbd>Tab</kbd> indents.
        </p>

        {runError && (
          <div className="nf-error">
            <strong>Error:</strong> {runError}
          </div>
        )}

        {result && (
          <div
            className={`nf-arena-result ${result.passed ? "pass" : "miss"}`}
            role="status"
            aria-live="polite"
          >
            <div className="nf-arena-result-head">
              <span className={`nf-arena-verdict ${result.passed ? "pass" : "miss"}`}>
                {result.passed ? "All checks passed" : "Checks did not pass"}
              </span>
              <span className="nf-muted">
                exit {result.exit_code ?? "killed"} · {result.duration_ms} ms
              </span>
            </div>
            {result.actual_stdout.trim() !== "" && (
              <pre className="nf-arena-output">{result.actual_stdout.trimEnd()}</pre>
            )}
            {result.stderr.trim() !== "" && (
              <pre className="nf-arena-output nf-stderr">{result.stderr.trimEnd()}</pre>
            )}
          </div>
        )}

        {solved && (
          <article className="nf-arena-postmortem">
            <h3>Postmortem</h3>
            <p>{active.postmortem}</p>
          </article>
        )}
      </section>
    </div>
  );
}
