import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { ProblemSummaryDto, ScreenDefinition, ScreenId } from "../types";

interface CommandPaletteProps {
  open: boolean;
  screens: ScreenDefinition[];
  problems: ProblemSummaryDto[];
  onClose: () => void;
  onSelectScreen: (id: ScreenId) => void;
  onSelectProblem: (id: string) => void;
  onToggleTheme: () => void;
}

type PaletteItem =
  | { key: string; kind: "screen"; label: string; hint: string; screen: ScreenId }
  | { key: string; kind: "problem"; label: string; hint: string; problem: string }
  | { key: string; kind: "action"; label: string; hint: string; action: "theme" };

/** Keyboard-driven jump list across screens, problems, and quick actions. */
export default function CommandPalette({
  open,
  screens,
  problems,
  onClose,
  onSelectScreen,
  onSelectProblem,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const screenItems: PaletteItem[] = screens.map((screen) => ({
      key: `screen:${screen.id}`,
      kind: "screen",
      label: screen.label,
      hint: screen.group === "main" ? "Main" : "Personal",
      screen: screen.id,
    }));
    const problemItems: PaletteItem[] = problems.map((problem) => ({
      key: `problem:${problem.id}`,
      kind: "problem",
      label: problem.title,
      hint: `Practice Lab · ${problem.topic} · ${problem.difficulty}`,
      problem: problem.id,
    }));
    const actionItems: PaletteItem[] = [
      {
        key: "action:theme",
        kind: "action",
        label: "Toggle theme",
        hint: "Appearance",
        action: "theme",
      },
    ];
    return [...screenItems, ...problemItems, ...actionItems];
  }, [screens, problems]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return items;
    return items.filter((item) =>
      `${item.label} ${item.hint}`.toLowerCase().includes(needle),
    );
  }, [items, query]);

  const clampedIndex =
    filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [clampedIndex, filtered.length]);

  if (!open) return null;

  function activate(item: PaletteItem) {
    if (item.kind === "screen") {
      onSelectScreen(item.screen);
    } else if (item.kind === "problem") {
      onSelectProblem(item.problem);
    } else {
      onToggleTheme();
    }
    onClose();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(filtered.length === 0 ? 0 : (clampedIndex + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(
        filtered.length === 0
          ? 0
          : (clampedIndex - 1 + filtered.length) % filtered.length,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = filtered[clampedIndex];
      if (item) activate(item);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <div className="nf-palette-backdrop" onClick={onClose}>
      <div
        className="nf-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="nf-palette-input"
          type="text"
          value={query}
          placeholder="Jump to a screen, problem, or action..."
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          spellCheck={false}
        />
        <div className="nf-palette-list">
          {filtered.length === 0 && <p className="nf-palette-empty">No matches.</p>}
          {filtered.map((item, index) => (
            <button
              key={item.key}
              ref={index === clampedIndex ? activeRef : undefined}
              className={`nf-palette-item ${index === clampedIndex ? "active" : ""}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => activate(item)}
            >
              <span className="nf-palette-label">{item.label}</span>
              <span className="nf-palette-hint">{item.hint}</span>
            </button>
          ))}
        </div>
        <div className="nf-palette-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>Enter</kbd> open
          </span>
          <span>
            <kbd>Esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
