import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";
import CommandPalette from "./components/CommandPalette";
import Academy from "./screens/Academy";
import AiMentor from "./screens/AiMentor";
import DeveloperTools from "./screens/DeveloperTools";
import EngineeringArena from "./screens/EngineeringArena";
import EpubReader from "./screens/EpubReader";
import Extensions from "./screens/Extensions";
import HomeDashboard from "./screens/HomeDashboard";
import MncAssessments from "./screens/MncAssessments";
import Observatory from "./screens/Observatory";
import PracticeLab from "./screens/PracticeLab";
import Profile from "./screens/Profile";
import Projects from "./screens/Projects";
import RevisionCentre from "./screens/RevisionCentre";
import Settings from "./screens/Settings";
import SystemDiagnostics from "./screens/SystemDiagnostics";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "./settings";
import type {
  DiagnosticsDto,
  ProblemSummaryDto,
  ScreenDefinition,
  ScreenId,
  StudioSettings,
} from "./types";

const SCREENS: ScreenDefinition[] = [
  { id: "home", label: "Home", group: "main", icon: "🏠" },
  { id: "academy", label: "Academy", group: "main", icon: "🎓" },
  { id: "epub-reader", label: "EPUB Reader", group: "main", icon: "📖" },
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

const LAST_PROBLEM_STORAGE_KEY = "nexforge_last_problem_v1";

function loadLastProblem(): string | null {
  try {
    return window.localStorage.getItem(LAST_PROBLEM_STORAGE_KEY);
  } catch {
    return null;
  }
}

const EXTENSIONS_STORAGE_KEY = "nexforge_extensions_v1";
const EXTENSIONS_CHANGED_EVENT = "nexforge:extensions-changed";
const TOKYO_NIGHT_EXTENSION_ID = "nexforge.tokyo-night-theme";
const TOKYO_NIGHT_THEME_CLASS = "ext-theme-tokyo-night";

/** True when `extensionId` is present in the installed set and enabled. */
function isExtensionEnabled(extensionId: string): boolean {
  try {
    const raw = window.localStorage.getItem(EXTENSIONS_STORAGE_KEY);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return false;
    return parsed.some((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) return false;
      const record = entry as { enabled?: unknown; manifest?: unknown };
      if (record.enabled !== true) return false;
      const manifest = record.manifest;
      if (typeof manifest !== "object" || manifest === null) return false;
      return (manifest as { id?: unknown }).id === extensionId;
    });
  } catch {
    return false;
  }
}

/** Applies (or clears) extension-provided runtime themes on <html>. */
function applyExtensionThemes() {
  document.documentElement.classList.toggle(
    TOKYO_NIGHT_THEME_CLASS,
    isExtensionEnabled(TOKYO_NIGHT_EXTENSION_ID),
  );
}

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ScreenId>("home");
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [settings, setSettings] = useState<StudioSettings>(loadSettings);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsDto | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(true);
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null);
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
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.style.setProperty(
      "--editor-font-size",
      `${settings.editorFontSize}px`,
    );
    document.documentElement.style.setProperty("--editor-tab-size", String(settings.tabSize));
    saveSettings(settings);
  }, [settings]);

  // Extension themes: applied on boot and whenever the Extensions screen
  // mutates the installed set (install / enable / disable / uninstall).
  useEffect(() => {
    applyExtensionThemes();
    window.addEventListener(EXTENSIONS_CHANGED_EVENT, applyExtensionThemes);
    return () => {
      window.removeEventListener(EXTENSIONS_CHANGED_EVENT, applyExtensionThemes);
    };
  }, []);

  const refreshDiagnostics = useCallback(() => {
    setDiagnosticsLoading(true);
    setDiagnosticsError(null);
    invoke<DiagnosticsDto>("get_diagnostics")
      .then((dto) => setDiagnostics(dto))
      .catch((err) => {
        setDiagnosticsError(typeof err === "string" ? err : String(err));
      })
      .finally(() => setDiagnosticsLoading(false));
  }, []);

  useEffect(() => {
    refreshDiagnostics();
  }, [refreshDiagnostics]);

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
  const pythonHealthy = diagnostics ? diagnostics.python_healthy : null;
  const aiConfigured =
    settings.aiEndpoint.trim() !== "" && settings.aiModel.trim() !== "";
  const aiStatusLabel = aiConfigured
    ? `AI · ${settings.aiProvider === "ollama" ? "Ollama" : "API"} · ${settings.aiModel}`
    : "AI · Not configured";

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
            onClick={() =>
              setSettings((current) => ({
                ...current,
                theme: current.theme === "dark" ? "light" : "dark",
              }))
            }
            title="Toggle theme"
          >
            {settings.theme === "dark" ? "☾ Dark" : "☀ Light"}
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
              <span
                className={`nf-status-dot ${
                  pythonHealthy === null ? "" : pythonHealthy ? "ok" : "warn"
                }`}
              />
              <span className="nf-status-text">
                Python Runtime ·{" "}
                {pythonHealthy === null ? "Checking" : pythonHealthy ? "Healthy" : "Unavailable"}
              </span>
            </span>
            <span className="nf-status-pill" title="AI connection">
              <span className={`nf-status-dot ${aiConfigured ? "ok" : ""}`} />
              <span className="nf-status-text">{aiStatusLabel}</span>
            </span>
          </div>
        </aside>

        <main className="nf-main-area">
          {activeScreen === "home" && (
            <HomeDashboard
              problems={problems}
              error={problemsError}
              lastProblemId={practiceProblemId}
              pythonHealthy={pythonHealthy}
              aiEndpoint={settings.aiEndpoint}
              onContinue={() => openPractice(practiceProblemId ?? undefined)}
              onOpenScreen={setActiveScreen}
            />
          )}

          {activeScreen === "academy" && (
            <Academy settings={settings} onOpenSettings={() => setActiveScreen("settings")} />
          )}

          {activeScreen === "epub-reader" && <EpubReader />}

          {activeScreen === "mentor" && (
            <AiMentor settings={settings} onOpenSettings={() => setActiveScreen("settings")} />
          )}

          {activeScreen === "arena" && <EngineeringArena tabSize={settings.tabSize} />}

          {activeScreen === "devtools" && <DeveloperTools tabSize={settings.tabSize} />}

          {activeScreen === "extensions" && <Extensions />}

          {activeScreen === "assessments" && <MncAssessments />}

          {activeScreen === "observatory" && <Observatory />}

          {activeScreen === "revision" && <RevisionCentre />}

          {activeScreen === "projects" && <Projects />}

          {activeScreen === "profile" && <Profile />}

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

          {activeScreen === "settings" && (
            <Settings
              settings={settings}
              onChange={(patch) => setSettings((current) => ({ ...current, ...patch }))}
              onReset={() => setSettings({ ...DEFAULT_SETTINGS })}
            />
          )}

          {activeScreen === "diagnostics" && (
            <SystemDiagnostics
              diagnostics={diagnostics}
              loading={diagnosticsLoading}
              error={diagnosticsError}
              onRefresh={refreshDiagnostics}
              aiEndpoint={settings.aiEndpoint}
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
          setSettings((current) => ({
            ...current,
            theme: current.theme === "dark" ? "light" : "dark",
          }))
        }
      />
    </div>
  );
}
