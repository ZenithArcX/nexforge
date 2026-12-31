import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

type Rating = "again" | "good" | "easy";

interface RevisionCard {
  id: string;
  topic: string;
  front: string;
  back: string;
  reps: number;
  intervalDays: number;
  nextDueAt: number;
  ease: number;
}

interface ReviewSuggestion {
  key: string;
  source: "assessments" | "arena";
  label: string;
  topic: string;
  status: "failed" | "attempted";
}

interface TopicSummary {
  topic: string;
  due: number;
  mastered: number;
  total: number;
}

const STORAGE_KEY = "nexforge_revision_v1";
const ASSESSMENTS_KEY = "nexforge_assessments_v1";
const ARENA_KEY = "nexforge_arena_done_v1";
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MASTERED_INTERVAL_DAYS = 21;

const SEED_CARDS: ReadonlyArray<Pick<RevisionCard, "topic" | "front" | "back">> = [
  {
    topic: "Python",
    front: "Why does `x = x + 1` inside a function raise `UnboundLocalError`?",
    back: "The assignment makes `x` local for the whole function body, so it is read before any local binding exists. Pass the value in as a parameter, or declare `nonlocal` / `global`.",
  },
  {
    topic: "Python",
    front: "What is the difference between a list and a tuple in CPython?",
    back: "Lists are mutable, overallocated `PyListObject`s with an owned pointer array. Tuples are immutable, fixed-size `PyTupleObject`s that can be interned and hashed, so they work as dict keys.",
  },
  {
    topic: "DSA",
    front: "Average vs worst-case complexity of a Python dict lookup, and why?",
    back: "Average O(1) through open addressing on a hash table; worst case O(n) when many keys collide. Small dicts keep key hashes inline to save allocations.",
  },
  {
    topic: "DSA",
    front: "When do you reach for a heap instead of sorting?",
    back: "When you need the k smallest / largest items or a running min-max: `heapq` gives O(n log k) instead of O(n log n) and works on streaming input.",
  },
  {
    topic: "DSA",
    front: "How do you detect a cycle in a linked list in O(1) space?",
    back: "Floyd's tortoise-and-hare: advance one pointer by 1 and another by 2. If they meet there is a cycle; walking from the head then finds the entry node.",
  },
  {
    topic: "OS",
    front: "Why can a threaded Python program still block on I/O?",
    back: "The GIL lets only one thread run bytecode, so CPU-bound work is serialized. Blocking C calls must release the GIL, and real parallelism needs processes or `asyncio`.",
  },
  {
    topic: "OS",
    front: "What is a page fault and when is it cheap?",
    back: "A trap when a virtual page is not resident. A minor fault maps an existing frame (cheap); a major fault must read from disk (expensive).",
  },
];

function makeId(): string {
  return `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function seedCards(): RevisionCard[] {
  return SEED_CARDS.map((seed) => ({
    ...seed,
    id: makeId(),
    reps: 0,
    intervalDays: 1,
    nextDueAt: 0,
    ease: 2.5,
  }));
}

function normalizeCard(value: unknown): RevisionCard[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const front = typeof record.front === "string" ? record.front : "";
  const back = typeof record.back === "string" ? record.back : "";
  if (!front.trim() || !back.trim()) return [];
  const topic = typeof record.topic === "string" ? record.topic.trim() : "";
  const id = typeof record.id === "string" ? record.id.trim() : "";
  return [
    {
      id: id || makeId(),
      topic: topic || "General",
      front,
      back,
      reps: Math.max(0, finiteNumber(record.reps, 0)),
      intervalDays: Math.max(0, finiteNumber(record.intervalDays, 1)),
      nextDueAt: finiteNumber(record.nextDueAt, 0),
      ease: finiteNumber(record.ease, 2.5),
    },
  ];
}

function loadCards(): RevisionCard[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return seedCards();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seedCards();
    return parsed.flatMap(normalizeCard);
  } catch {
    return seedCards();
  }
}

function readStored(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function humanize(value: string): string {
  return value
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (char) => char.toUpperCase());
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

/**
 * Best-effort reader for `nexforge_assessments_v1` / `nexforge_arena_done_v1`.
 * The stored shape is not owned by this screen, so every branch is defensive:
 * arrays of strings, arrays of records, and `id -> boolean | score` maps are all
 * understood, and anything unrecognised is simply skipped.
 */
function collectSuggestions(
  source: ReviewSuggestion["source"],
  raw: unknown,
): ReviewSuggestion[] {
  if (raw === null || raw === undefined) return [];

  const found: ReviewSuggestion[] = [];
  const defaultTopic = source === "arena" ? "Bug Hunter" : "Assessment";

  const push = (key: string, label: string, topic: string, status: ReviewSuggestion["status"]) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const id = `${source}:${key}`;
    if (found.some((item) => item.key === id)) return;
    found.push({ key: id, source, label: trimmed, topic: topic.trim() || defaultTopic, status });
  };

  const visit = (key: string, entry: unknown) => {
    if (entry === null || entry === undefined || entry === false) return;
    if (typeof entry === "boolean") {
      push(key, humanize(key), "", "attempted");
      return;
    }
    if (typeof entry === "string") {
      push(key, entry.trim() || humanize(key), "", "attempted");
      return;
    }
    if (typeof entry === "number") {
      push(key, humanize(key), "", entry < 100 ? "failed" : "attempted");
      return;
    }
    if (Array.isArray(entry)) {
      entry.forEach((item, index) => visit(`${key}-${index}`, item));
      return;
    }
    if (typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const label =
        firstString(record.title, record.name, record.problemId, record.slug, record.id) ?? key;
      const topic = firstString(record.topic, record.category, record.track) ?? "";
      const score = firstNumber(record.score, record.score_percent, record.best_score_percent);
      const failed =
        record.passed === false ||
        record.correct === false ||
        record.solved === false ||
        (score !== null && score < 100);
      push(key, humanize(label), topic, failed ? "failed" : "attempted");
    }
  };

  if (Array.isArray(raw)) {
    raw.forEach((entry, index) => visit(`item-${index}`, entry));
  } else if (typeof raw === "object") {
    Object.entries(raw as Record<string, unknown>).forEach(([key, entry]) => visit(key, entry));
  }

  return found;
}

function suggestionFront(item: ReviewSuggestion): string {
  return `Re-attempt: ${item.label}`;
}

function applyRating(card: RevisionCard, rating: Rating): RevisionCard {
  const base = Math.max(card.intervalDays, 1);
  let intervalDays: number;
  let ease: number;

  if (rating === "again") {
    intervalDays = 1;
    ease = Math.max(1.3, card.ease - 0.2);
  } else if (rating === "good") {
    intervalDays = Math.max(1, Math.round(base * 2));
    ease = card.ease;
  } else {
    intervalDays = Math.max(1, Math.round(base * 3.5));
    ease = Math.min(3, card.ease + 0.1);
  }

  return {
    ...card,
    reps: card.reps + 1,
    intervalDays,
    ease,
    nextDueAt: Date.now() + intervalDays * DAY_MS,
  };
}

function formatDueLabel(timestamp: number, now: number): string {
  const diff = timestamp - now;
  if (diff <= 0) return "due now";
  if (diff < DAY_MS) {
    const hours = Math.max(1, Math.round(diff / HOUR_MS));
    return hours <= 1 ? "in under an hour" : `in about ${hours}h`;
  }
  const days = Math.round(diff / DAY_MS);
  return days <= 1 ? "tomorrow" : `in ${days} days`;
}

export default function RevisionCentre() {
  const [cards, setCards] = useState<RevisionCard[]>(loadCards);
  const [revealed, setRevealed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [draft, setDraft] = useState({ topic: "", front: "", back: "" });
  const [draftError, setDraftError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cards));
    } catch {
      // Private mode or a full quota: the in-memory queue still works.
    }
  }, [cards]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 2400);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const dueCards = useMemo(
    () =>
      cards
        .filter((card) => card.nextDueAt <= now)
        .sort((a, b) => a.nextDueAt - b.nextDueAt),
    [cards, now],
  );

  const nextDueAt = useMemo(() => {
    const upcoming = cards
      .filter((card) => card.nextDueAt > now)
      .map((card) => card.nextDueAt);
    return upcoming.length > 0 ? Math.min(...upcoming) : null;
  }, [cards, now]);

  const topicSummary = useMemo<TopicSummary[]>(() => {
    const byTopic = new Map<string, TopicSummary>();
    for (const card of cards) {
      const bucket = byTopic.get(card.topic) ?? {
        topic: card.topic,
        due: 0,
        mastered: 0,
        total: 0,
      };
      bucket.total += 1;
      if (card.nextDueAt <= now) {
        bucket.due += 1;
      } else if (card.intervalDays >= MASTERED_INTERVAL_DAYS) {
        bucket.mastered += 1;
      }
      byTopic.set(card.topic, bucket);
    }
    return [...byTopic.values()].sort(
      (a, b) => b.due - a.due || a.topic.localeCompare(b.topic),
    );
  }, [cards, now]);

  const suggestions = useMemo(() => {
    const merged = [
      ...collectSuggestions("assessments", readStored(ASSESSMENTS_KEY)),
      ...collectSuggestions("arena", readStored(ARENA_KEY)),
    ];
    const queued = new Set(cards.map((card) => card.front.trim().toLowerCase()));
    return merged.filter((item) => !queued.has(suggestionFront(item).toLowerCase()));
  }, [cards]);

  const activeCard = dueCards.length > 0 ? dueCards[0] : null;

  function addCard(card: RevisionCard) {
    setCards((previous) => [card, ...previous]);
    setNow(Date.now());
  }

  function rateActive(rating: Rating) {
    if (!activeCard) return;
    const ratedId = activeCard.id;
    setCards((previous) =>
      previous.map((card) => (card.id === ratedId ? applyRating(card, rating) : card)),
    );
    setRevealed(false);
  }

  function handleAddDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const front = draft.front.trim();
    const back = draft.back.trim();
    if (!front || !back) {
      setDraftError("Both the question and the answer are required.");
      return;
    }
    addCard({
      id: makeId(),
      topic: draft.topic.trim() || "General",
      front,
      back,
      reps: 0,
      intervalDays: 1,
      nextDueAt: 0,
      ease: 2.5,
    });
    setDraft({ topic: draft.topic, front: "", back: "" });
    setDraftError(null);
    setRevealed(false);
    setFlash("Card added to the Due Today queue.");
  }

  function handleAddSuggestion(item: ReviewSuggestion) {
    addCard({
      id: makeId(),
      topic: item.topic,
      front: suggestionFront(item),
      back: `Re-run this item, record the fix, and name the root cause (${item.status} in ${
        item.source === "arena" ? "Engineering Arena" : "MNC Assessments"
      }).`,
      reps: 0,
      intervalDays: 1,
      nextDueAt: 0,
      ease: 2.5,
    });
    setRevealed(false);
    setFlash(`Queued "${item.label}".`);
  }

  return (
    <div className="nf-revision">
      <div className="nf-revision-head">
        <div>
          <h1>Revision Centre</h1>
          <p className="nf-muted">
            Spaced repetition for the concepts that keep slipping. {cards.length} card
            {cards.length === 1 ? "" : "s"} in the deck · {dueCards.length} due now.
          </p>
        </div>
        <div className="nf-pills">
          <span className="nf-badge wip">{dueCards.length} due</span>
          <span className="nf-badge">{cards.length} total</span>
        </div>
      </div>

      <div className="nf-revision-grid">
        <section className="nf-card">
          <h2 className="nf-card-title">Due Today</h2>
          {activeCard ? (
            <div className="nf-revision-card">
              <div className="nf-revision-meta">
                <span className="nf-tag">{activeCard.topic}</span>
                <span className="nf-muted">
                  rep {activeCard.reps + 1} · ease {activeCard.ease.toFixed(1)} · interval{" "}
                  {activeCard.intervalDays}d
                </span>
              </div>
              <p className="nf-revision-front">{activeCard.front}</p>
              {revealed ? (
                <>
                  <p className="nf-revision-back">{activeCard.back}</p>
                  <div className="nf-revision-actions">
                    <button
                      type="button"
                      className="nf-topbar-btn"
                      onClick={() => rateActive("again")}
                      title="Re-queue this card tomorrow"
                    >
                      Again · 1d
                    </button>
                    <button
                      type="button"
                      className="nf-topbar-btn"
                      onClick={() => rateActive("good")}
                      title="Double the current interval"
                    >
                      Good · ×2
                    </button>
                    <button
                      type="button"
                      className="nf-topbar-btn active"
                      onClick={() => rateActive("easy")}
                      title="Stretch the interval by 3.5x"
                    >
                      Easy · ×3.5
                    </button>
                  </div>
                </>
              ) : (
                <div className="nf-revision-actions">
                  <button type="button" className="nf-run" onClick={() => setRevealed(true)}>
                    Reveal Answer
                  </button>
                </div>
              )}
              <p className="nf-muted">
                {dueCards.length > 1
                  ? `${dueCards.length - 1} more card${dueCards.length - 1 === 1 ? "" : "s"} due after this one.`
                  : "This is the last card due right now."}
              </p>
            </div>
          ) : (
            <div className="nf-revision-empty">
              <p className="nf-muted">Nothing due right now — come back later or add a card.</p>
              {nextDueAt !== null && (
                <p className="nf-muted">Next card is {formatDueLabel(nextDueAt, now)}.</p>
              )}
            </div>
          )}
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Add a custom card</h2>
          <form className="nf-revision-form" onSubmit={handleAddDraft}>
            <label className="nf-field">
              <span className="nf-field-label">Topic</span>
              <input
                className="nf-input"
                value={draft.topic}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, topic: event.target.value }))
                }
                placeholder="Python"
              />
            </label>
            <label className="nf-field">
              <span className="nf-field-label">Question / Front</span>
              <textarea
                className="nf-input nf-revision-input"
                value={draft.front}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, front: event.target.value }))
                }
                placeholder="Why does mutating a list while iterating skip elements?"
              />
            </label>
            <label className="nf-field">
              <span className="nf-field-label">Answer / Back</span>
              <textarea
                className="nf-input nf-revision-input"
                value={draft.back}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, back: event.target.value }))
                }
                placeholder="The iterator tracks an index, so removing an item shifts the tail left and the next element is skipped. Iterate over a copy instead."
              />
            </label>
            {draftError && <p className="nf-error">{draftError}</p>}
            {flash && <p className="nf-muted">{flash}</p>}
            <div className="nf-revision-actions">
              <button type="submit" className="nf-run">
                Add to queue
              </button>
            </div>
          </form>
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Weak topics</h2>
          {topicSummary.length === 0 ? (
            <p className="nf-muted">No cards yet — add your first one on the left.</p>
          ) : (
            <ul className="nf-topic-list">
              {topicSummary.map((entry) => {
                const masteredPercent =
                  entry.total === 0 ? 0 : Math.round((entry.mastered / entry.total) * 100);
                return (
                  <li className="nf-topic-row" key={entry.topic}>
                    <div className="nf-topic-head">
                      <span className="nf-topic-name">{entry.topic}</span>
                      <span className="nf-muted">
                        {entry.due} due · {entry.mastered} mastered · {entry.total} total
                      </span>
                    </div>
                    <div className="nf-progress">
                      <div
                        className="nf-progress-fill"
                        style={{ width: `${masteredPercent}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="nf-card">
          <h2 className="nf-card-title">Review next</h2>
          <p className="nf-muted">
            Failed or attempted items pulled from MNC Assessments and Engineering Arena.
          </p>
          {suggestions.length === 0 ? (
            <p className="nf-muted">
              Nothing to suggest yet — finish an assessment or a bug hunt and they will appear
              here.
            </p>
          ) : (
            <ul className="nf-suggestion-list">
              {suggestions.map((item) => (
                <li className="nf-suggestion" key={item.key}>
                  <div className="nf-suggestion-text">
                    <span className="nf-suggestion-label">{item.label}</span>
                    <span className="nf-suggestion-meta">
                      <span className="nf-tag">{item.topic}</span>
                      <span
                        className={`nf-tag ${
                          item.status === "failed" ? "nf-tag-hard" : "nf-tag-easy"
                        }`}
                      >
                        {item.status}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    className="nf-reset"
                    onClick={() => handleAddSuggestion(item)}
                  >
                    Add
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
