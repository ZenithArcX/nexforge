import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

const STORAGE_KEY = "nexforge_projects_v1";

const TEMPLATES = ["Python Script", "CLI Tool", "Algorithms Pack", "Web API"] as const;
type ProjectTemplate = (typeof TEMPLATES)[number];

const STATUSES = ["active", "completed", "archived"] as const;
type ProjectStatus = (typeof STATUSES)[number];

const STATUS_LABELS: Record<ProjectStatus, string> = {
  active: "Active",
  completed: "Completed",
  archived: "Archived",
};

const STATUS_ORDER: Record<ProjectStatus, number> = {
  active: 0,
  completed: 1,
  archived: 2,
};

type StatusFilter = "all" | ProjectStatus;

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "completed", label: "Completed" },
  { id: "archived", label: "Archived" },
];

interface Project {
  id: string;
  name: string;
  template: ProjectTemplate;
  tags: string[];
  /** Optional path on disk; purely informational, never touched by the app. */
  path: string;
  notes: string;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  /** Seeded example so first launch is not an empty screen. */
  sample: boolean;
}

interface NewProjectValues {
  name: string;
  template: ProjectTemplate;
  tags: string[];
  path: string;
  notes: string;
}

function seedProjects(): Project[] {
  const timestamp = new Date().toISOString();
  return [
    {
      id: "sample-python-cli",
      name: "Python CLI Starter",
      template: "CLI Tool",
      tags: ["python", "argparse", "starter"],
      path: "~/nexforge/projects/python-cli-starter",
      notes:
        "Sample project — a barebones argparse entry point you can grow into a real command-line tool.",
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
      sample: true,
    },
    {
      id: "sample-mini-log-parser",
      name: "Mini Log Parser",
      template: "Python Script",
      tags: ["python", "regex", "logging"],
      path: "~/nexforge/projects/mini-log-parser",
      notes:
        "Sample project — reads a log file, tallies entries per level, and prints a compact summary.",
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
      sample: true,
    },
  ];
}

function normalizeProject(value: unknown): Project | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || typeof raw.name !== "string") return null;

  const template = TEMPLATES.includes(raw.template as ProjectTemplate)
    ? (raw.template as ProjectTemplate)
    : "Python Script";
  const status = STATUSES.includes(raw.status as ProjectStatus)
    ? (raw.status as ProjectStatus)
    : "active";
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((tag): tag is string => typeof tag === "string")
    : [];
  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString();

  return {
    id: raw.id,
    name: raw.name,
    template,
    status,
    tags,
    path: typeof raw.path === "string" ? raw.path : "",
    notes: typeof raw.notes === "string" ? raw.notes : "",
    createdAt,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : createdAt,
    sample: raw.sample === true,
  };
}

function loadProjects(): Project[] {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return seedProjects();
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return seedProjects();
    return parsed.map(normalizeProject).filter((project): project is Project => project !== null);
  } catch {
    return seedProjects();
  }
}

function persistProjects(projects: Project[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
  } catch {
    // Storage unavailable; keep working in memory.
  }
}

function createId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `project-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function parseTags(input: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const chunk of input.split(",")) {
    const tag = chunk.trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().slice(0, 10);
}

function buildPortfolioMarkdown(projects: Project[]): string {
  const completed = projects
    .filter((project) => project.status === "completed")
    .sort((a, b) => a.name.localeCompare(b.name));

  const lines: string[] = [
    "# NexForge Portfolio",
    "",
    `_Generated ${formatDate(new Date().toISOString())} · ${completed.length} completed project${
      completed.length === 1 ? "" : "s"
    }._`,
    "",
  ];

  if (completed.length === 0) {
    lines.push("_No completed projects yet._", "");
    return lines.join("\n");
  }

  for (const project of completed) {
    lines.push(`## ${project.name}`, "");
    lines.push(`- **Template:** ${project.template}`);
    if (project.tags.length > 0) {
      lines.push(`- **Tags:** ${project.tags.join(", ")}`);
    }
    if (project.path.trim() !== "") {
      lines.push(`- **Local path:** \`${project.path.trim()}\``);
    }
    lines.push(`- **Created:** ${formatDate(project.createdAt)}`);
    lines.push(`- **Completed:** ${formatDate(project.updatedAt)}`);
    lines.push("");
    if (project.notes.trim() !== "") {
      lines.push(project.notes.trim(), "");
    }
  }

  return lines.join("\n");
}

function downloadMarkdown(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface ProjectFormProps {
  onCancel: () => void;
  onCreate: (values: NewProjectValues) => void;
}

function ProjectForm({ onCancel, onCreate }: ProjectFormProps) {
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<ProjectTemplate>("Python Script");
  const [tagsInput, setTagsInput] = useState("");
  const [path, setPath] = useState("");
  const [notes, setNotes] = useState("");
  const nameRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onCancel]);

  const trimmedName = name.trim();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmedName) return;
    onCreate({
      name: trimmedName,
      template,
      tags: parseTags(tagsInput),
      path: path.trim(),
      notes: notes.trim(),
    });
  }

  return (
    <div
      className="nf-palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <form
        className="nf-palette"
        role="dialog"
        aria-modal="true"
        aria-label="New project"
        onSubmit={handleSubmit}
        style={{ maxHeight: "80vh" }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
            padding: 16,
            overflowY: "auto",
          }}
        >
          <h2 style={{ margin: 0, fontSize: "1rem" }}>New Project</h2>

          <label className="nf-field">
            <span className="nf-field-label">Name</span>
            <input
              ref={nameRef}
              className="nf-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Log Anomaly Scanner"
              required
            />
          </label>

          <label className="nf-field">
            <span className="nf-field-label">Template</span>
            <select
              className="nf-input"
              value={template}
              onChange={(event) => setTemplate(event.target.value as ProjectTemplate)}
            >
              {TEMPLATES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>

          <label className="nf-field">
            <span className="nf-field-label">Stack / Tags</span>
            <input
              className="nf-input"
              value={tagsInput}
              onChange={(event) => setTagsInput(event.target.value)}
              placeholder="python, cli, sqlite"
            />
          </label>

          <label className="nf-field">
            <span className="nf-field-label">Local Path (optional)</span>
            <input
              className="nf-input"
              value={path}
              onChange={(event) => setPath(event.target.value)}
              placeholder="~/nexforge/projects/my-project"
            />
          </label>

          <label className="nf-field">
            <span className="nf-field-label">Notes</span>
            <textarea
              className="nf-input"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="What is this project about?"
              style={{ minHeight: 70, lineHeight: 1.5, resize: "vertical" }}
            />
          </label>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            padding: 12,
            borderTop: "1px solid var(--nf-border-muted)",
          }}
        >
          <button type="button" className="nf-reset" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="nf-run" disabled={!trimmedName}>
            Create Project
          </button>
        </div>
      </form>
    </div>
  );
}

export default function Projects() {
  const [projects, setProjects] = useState<Project[]>(loadProjects);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    persistProjects(projects);
  }, [projects]);

  const closeForm = useCallback(() => setFormOpen(false), []);

  const createProject = useCallback((values: NewProjectValues) => {
    const timestamp = new Date().toISOString();
    setProjects((previous) => [
      {
        id: createId(),
        name: values.name,
        template: values.template,
        tags: values.tags,
        path: values.path,
        notes: values.notes,
        status: "active",
        createdAt: timestamp,
        updatedAt: timestamp,
        sample: false,
      },
      ...previous,
    ]);
    setFormOpen(false);
  }, []);

  const setStatus = useCallback((id: string, status: ProjectStatus) => {
    setProjects((previous) =>
      previous.map((project) =>
        project.id === id
          ? { ...project, status, updatedAt: new Date().toISOString() }
          : project,
      ),
    );
  }, []);

  const removeProject = useCallback((id: string) => {
    setProjects((previous) => previous.filter((project) => project.id !== id));
    setConfirmId((current) => (current === id ? null : current));
  }, []);

  const completedCount = useMemo(
    () => projects.filter((project) => project.status === "completed").length,
    [projects],
  );

  const visibleProjects = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return projects
      .filter((project) => statusFilter === "all" || project.status === statusFilter)
      .filter((project) => {
        if (!needle) return true;
        return (
          project.name.toLowerCase().includes(needle) ||
          project.tags.some((tag) => tag.toLowerCase().includes(needle))
        );
      })
      .sort(
        (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name),
      );
  }, [projects, statusFilter, query]);

  function exportPortfolio() {
    downloadMarkdown("nexforge-portfolio.md", buildPortfolioMarkdown(projects));
  }

  return (
    <div className="nf-revision">
      <header className="nf-revision-head">
        <div>
          <h1>Projects</h1>
          <p className="nf-muted">
            Local workspaces and a lightweight portfolio. Everything stays on this machine.
          </p>
        </div>
        <div className="nf-revision-actions">
          <button className="nf-run" onClick={() => setFormOpen(true)}>
            + New Project
          </button>
          <button
            className="nf-reset"
            onClick={exportPortfolio}
            disabled={completedCount === 0}
            title="Download completed projects as Markdown"
          >
            Export Portfolio
          </button>
        </div>
      </header>

      <section className="nf-filters" aria-label="Project filters">
        <input
          className="nf-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by name or tag"
          aria-label="Search projects by name or tag"
        />
        <div className="nf-filter-group">
          <span className="nf-filter-label">Status</span>
          <div className="nf-pills">
            {FILTERS.map((filter) => (
              <button
                key={filter.id}
                className={`nf-pill ${statusFilter === filter.id ? "active" : ""}`}
                onClick={() => setStatusFilter(filter.id)}
                aria-pressed={statusFilter === filter.id}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>
        <p className="nf-muted">
          {visibleProjects.length} of {projects.length} project
          {projects.length === 1 ? "" : "s"} · {completedCount} completed
        </p>
      </section>

      {visibleProjects.length === 0 ? (
        <p className="nf-muted nf-empty">No projects match this filter.</p>
      ) : (
        <div className="nf-revision-grid">
          {visibleProjects.map((project) => {
            const confirmPending = confirmId === project.id;
            return (
              <article key={project.id} className="nf-card nf-revision-card">
                <div className="nf-revision-meta">
                  <span className="nf-tag">{project.template}</span>
                  <span className={`nf-badge${project.status === "completed" ? " done" : ""}`}>
                    {STATUS_LABELS[project.status]}
                  </span>
                  {project.sample && <span className="nf-badge wip">Sample</span>}
                </div>

                <h2 className="nf-revision-front">{project.name}</h2>

                {project.tags.length > 0 && (
                  <div className="nf-tags">
                    {project.tags.map((tag) => (
                      <span key={tag} className="nf-tag">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                {project.notes.trim() !== "" && <p className="nf-muted">{project.notes}</p>}

                {project.path.trim() !== "" && (
                  <p className="nf-muted nf-mono">{project.path}</p>
                )}

                <div className="nf-pills">
                  {STATUSES.map((status) => (
                    <button
                      key={status}
                      className={`nf-pill ${project.status === status ? "active" : ""}`}
                      onClick={() => setStatus(project.id, status)}
                      aria-pressed={project.status === status}
                    >
                      {STATUS_LABELS[status]}
                    </button>
                  ))}
                </div>

                <div className="nf-revision-actions">
                  <button
                    className="nf-reset"
                    onClick={() =>
                      setStatus(
                        project.id,
                        project.status === "completed" ? "active" : "completed",
                      )
                    }
                  >
                    {project.status === "completed" ? "Reopen Project" : "Mark Complete"}
                  </button>

                  {confirmPending ? (
                    <>
                      <span className="nf-muted">Delete this project?</span>
                      <button className="nf-reset" onClick={() => removeProject(project.id)}>
                        Yes, delete
                      </button>
                      <button className="nf-reset" onClick={() => setConfirmId(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button className="nf-reset" onClick={() => setConfirmId(project.id)}>
                      Delete
                    </button>
                  )}
                </div>

                <span className="nf-muted nf-mono">
                  Created {formatDate(project.createdAt)} · Updated {formatDate(project.updatedAt)}
                </span>
              </article>
            );
          })}
        </div>
      )}

      {formOpen && <ProjectForm onCancel={closeForm} onCreate={createProject} />}
    </div>
  );
}
