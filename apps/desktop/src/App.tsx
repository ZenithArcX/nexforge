import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";
import CommandPalette from "./components/CommandPalette";
import HomeDashboard from "./screens/HomeDashboard";
import PlaceholderScreen from "./screens/PlaceholderScreen";
import PracticeLab from "./screens/PracticeLab";
import type { ProblemSummaryDto, ScreenDefinition, ScreenId } from "./types";

const SCREENS: ScreenDefinition[] = [
  { id: "home", label: "Home", group: "main", icon: "🏠" },
  { id: "academy", label: "Academy", group: "main", icon: "🎓" },
  { id: "practice", label: "Practice Lab", group: "main", icon: "🧪" },
  { id: "arena", label: "Engineering Arena", group: "main", icon: "🏗️" },
  { id: "assessments", label: "MNC Assessments", group: "main", icon: "🏢" },
  { id: "mentor", label: "AI Mentor", group: "main", icon: "🤖" },
  { id: "observatory", label: "Observatory", group: "main", icon: "🔭" },
  { id: "devtools", label: "Developer Tools", group: "main", icon: "🛠️" },
  { id: "extensions", label: "Extensions", group: "main", icon: "🧩" },
  { id: "projects", label: "Projects", group: "main", icon: "📁" },
  { id: "revision", label: "Revision Centre", group: "personal", icon: "🔁" },
  { id: "profile", label: "Profile", group: "personal", icon: "👤" },
  { id: "settings", label: "Settings", group: "personal", icon: "⚙️" },
  { id: "diagnostics", label: "System Diagnostics", group: "personal", icon: "🩺" },
];

type PlaceholderId = Exclude<ScreenId, "home" | "practice">;

const PLACEHOLDERS: Record<PlaceholderId, { summary: string; items: string[] }> = {
  academy: {
    summary: "Structured Python curriculum with lessons, checkpoints, and graded exercises.",
    items: [
      "Lesson player with runnable snippets",
      "Checkpoint quizzes tied to progress",
      "Curated textbook chapters (read-only)",
    ],
  },
  arena: {
    summary: "Long-form engineering challenges that combine several modules into one build.",
    items: [
      "Multi-file project briefs",
      "Architecture review checkpoints",
      "Benchmark scoring against reference solutions",
    ],
  },
  assessments: {
    summary: "Timed assessment sets modelled on MNC hiring screens.",
    items: ["Timed test sessions", "Per-section scoring", "Post-assessment breakdown"],
  },
  mentor: {
    summary: "Local AI assistance for hints, explanations, and code review.",
    items: [
      "Ollama / OpenAI-compatible adapter",
      "Context-aware hints",
      "Conversation history stored locally",
    ],
  },
  observatory: {
    summary: "Insight into your practice history and skill trends.",
    items: ["Topic mastery charts", "Attempt timelines", "Weak-area recommendations"],
  },
  devtools: {
    summary: "Inspection utilities for the engine and stored data.",
    items: [
      "SQLite browser for submissions",
      "Execution trace viewer",
      "Problem pack validator",
    ],
  },
  extensions: {
    summary: "Installable add-ons that extend the studio.",
    items: ["Extension registry", "Sandboxed extension runtime", "Enable / disable per workspace"],
  },
  projects: {
    summary: "Free-form workspaces for your own Python projects.",
    items: [
      "Multi-file editor",
      "Project-scoped run configurations",
      "Export to a local folder",
    ],
  },
  revision: {
    summary: "Spaced-repetition queue built from your past mistakes.",
    items: ["Review queue", "Flashcards from failed cases", "Scheduling controls"],
  },
  profile: {
    summary: "Your local identity and learning summary.",
    items: ["Display name and avatar", "Solved / attempted totals", "Export progress as JSON"],
  },
  settings: {
    summary: "Studio preferences stored on this machine.",
    items: ["Theme and density", "Execution limits", "Editor behaviour"],
  },
  diagnostics: {
    summary: "Health checks for the local runtime and storage.",
    items: ["Python interpreter detection", "SQLite integrity check", "Log bundle export"],
  },
};

type Theme = "dark" | "light";

const THEME_STORAGE_KEY = "nexforge_theme_v1";
const LAST_PROBLEM_STORAGE_KEY = "nexforge_last_problem_v1";

function loadTheme(): Theme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function loadLastProblem(): string | null {
  try {
    return window.localStorage.getItem(LAST_PROBLEM_STORAGE_KEY);
  } catch {
    return null;
  }
}

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ScreenId>("home");
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [problems, setProblems] = useState<ProblemSummaryDto[]>([]);
  const [problemsLoading, setProblemsLoading] = useState(true);
  const [problemsError, setProblemsError] = useState<string | null>(null);
  const [practiceProblemId, setPracticeProblemId] = useState<string | null>(loadLastProblem);

  useEffect(() => {
    let active = true;
    invoke<ProblemSummaryDto[]>("list_problems")
      .then((list) => {
        if (!active) return;
        setProblems(list);
        setPracticeProblemId((current) => {
          if (current && list.some((problem) => problem.id === current)) {
            return current;
          }
          return list[0]?.id ?? null;
        });
      })
      .catch((err) => {
        if (!active) return;
        setProblemsError(typeof err === "string" ? err : String(err));
      })
      .finally(() => {
        if (active) setProblemsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Theme still applies for this session.
    }
  }, [theme]);

  useEffect(() => {
    if (!practiceProblemId) return;
    try {
      window.localStorage.setItem(LAST_PROBLEM_STORAGE_KEY, practiceProblemId);
    } catch {
      // Ignore storage failures; the in-memory selection still works.
    }
  }, [practiceProblemId]);

  useEffect(() => {
    function handleWindowKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && (event.key === "k" || event.key === "K")) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.key === "Escape" && paletteOpen) {
        event.preventDefault();
        setPaletteOpen(false);
      }
    }
    window.addEventListener("keydown", handleWindowKey);
    return () => window.removeEventListener("keydown", handleWindowKey);
  }, [paletteOpen]);

  const activeDefinition =
    SCREENS.find((screen) => screen.id === activeScreen) ?? SCREENS[0];
  const activeProblem =
    problems.find((problem) => problem.id === practiceProblemId) ?? null;
  const runtimeHealthy = !problemsLoading && problemsError === null && problems.length > 0;

  function openPractice(problemId?: string) {
    if (problemId) {
      setPracticeProblemId(problemId);
    }
    setActiveScreen("practice");
  }

  function handleProblemUpdated(
    id: string,
    patch: Partial<Pick<ProblemSummaryDto, "attempts" | "best_score_percent" | "completed">>,
  ) {
    setProblems((prev) =>
      prev.map((problem) => (problem.id === id ? { ...problem, ...patch } : problem)),
    );
  }

  return (
    <div className="nf-app">
      <header className="nf-topbar">
        <div className="nf-topbar-left">
          <button
            className="nf-topbar-btn nf-topbar-icon"
            onClick={() => setRailCollapsed((collapsed) => !collapsed)}
            title={railCollapsed ? "Expand navigation" : "Collapse navigation"}
            aria-label={railCollapsed ? "Expand navigation" : "Collapse navigation"}
            aria-expanded={!railCollapsed}
          >
            {railCollapsed ? "»" : "«"}
          </button>
          <nav className="nf-topbar-crumbs" aria-label="Breadcrumb">
            <span className="nf-crumb">NexForge</span>
            <span className="nf-crumb-sep">/</span>
            <span className="nf-crumb active">{activeDefinition.label}</span>
            {activeScreen === "practice" && activeProblem && (
              <>
                <span className="nf-crumb-sep">/</span>
                <span className="nf-crumb">{activeProblem.title}</span>
              </>
            )}
          </nav>
        </div>

        <div className="nf-topbar-right">
          <button
            className="nf-topbar-btn"
            onClick={() => setTheme((current) => (current === "dark" ? "light" : "dark"))}
            title="Toggle theme"
          >
            {theme === "dark" ? "☾ Dark" : "☀ Light"}
          </button>
          <button
            className="nf-topbar-btn nf-kbd-btn"
            onClick={() => setPaletteOpen(true)}
            title="Open command palette (Ctrl+K)"
          >
            Command <kbd>Ctrl K</kbd>
          </button>
        </div>
      </header>

      <div className="nf-shell">
        <aside
          className={`nf-rail ${railCollapsed ? "collapsed" : ""}`}
          aria-label="Primary navigation"
        >
          {(["main", "personal"] as const).map((group) => (
            <div className="nf-rail-group" key={group}>
              <span className="nf-rail-group-label">
                {group === "main" ? "Main" : "Personal"}
              </span>
              {SCREENS.filter((screen) => screen.group === group).map((screen) => (
                <button
                  key={screen.id}
                  className={`nf-rail-item ${activeScreen === screen.id ? "active" : ""}`}
                  onClick={() => setActiveScreen(screen.id)}
                  title={screen.label}
                  aria-current={activeScreen === screen.id ? "page" : undefined}
                >
                  <span className="nf-rail-icon" aria-hidden="true">
                    {screen.icon}
                  </span>
                  <span className="nf-rail-label">{screen.label}</span>
                </button>
              ))}
            </div>
          ))}

          <div className="nf-rail-footer">
            <span className="nf-status-pill" title="Python runtime">
              <span className={`nf-status-dot ${runtimeHealthy ? "ok" : "warn"}`} />
              <span className="nf-status-text">
                Python Runtime · {runtimeHealthy ? "Healthy" : "Unknown"}
              </span>
            </span>
            <span className="nf-status-pill" title="AI connection">
              <span className="nf-status-dot" />
              <span className="nf-status-text">AI · Not configured</span>
            </span>
          </div>
        </aside>

        <main className="nf-main-area">
          {activeScreen === "home" && (
            <HomeDashboard
              problems={problems}
              loading={problemsLoading}
              error={problemsError}
              lastProblemId={practiceProblemId}
              onContinue={() => openPractice(practiceProblemId ?? undefined)}
              onOpenScreen={setActiveScreen}
            />
          )}

          {activeScreen === "practice" && (
            <PracticeLab
              problems={problems}
              loading={problemsLoading}
              loadError={problemsError}
              selectedId={practiceProblemId}
              onSelectProblem={setPracticeProblemId}
              onProblemUpdated={handleProblemUpdated}
            />
          )}

          {activeScreen !== "home" && activeScreen !== "practice" && (
            <PlaceholderScreen
              title={activeDefinition.label}
              summary={PLACEHOLDERS[activeScreen].summary}
              items={PLACEHOLDERS[activeScreen].items}
              onOpenPractice={() => openPractice()}
            />
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        screens={SCREENS}
        problems={problems}
        onClose={() => setPaletteOpen(false)}
        onSelectScreen={setActiveScreen}
        onSelectProblem={(id) => openPractice(id)}
        onToggleTheme={() =>
          setTheme((current) => (current === "dark" ? "light" : "dark"))
        }
      />
    </div>
  );
}
