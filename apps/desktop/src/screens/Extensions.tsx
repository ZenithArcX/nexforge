import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent } from "react";

const STORAGE_KEY = "nexforge_extensions_v1";
const REGISTRY_STORAGE_KEY = "nexforge_extensions_registry_url_v1";
const DEFAULT_REGISTRY_URL =
  "https://raw.githubusercontent.com/ZenithArcX/nexforge-extensions/main/registry.json";

const EXTENSION_TYPES = ["content-pack", "problem-pack", "theme", "widget"] as const;
export type ExtensionType = (typeof EXTENSION_TYPES)[number];
const EXTENSION_TYPE_SET = new Set<string>(EXTENSION_TYPES);

/** Strict namespaced id: `<publisher>.<name>` in lowercase kebab-case. */
const EXTENSION_ID_PATTERN = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

const EXTENSIONS_CHANGED_EVENT = "nexforge:extensions-changed";

/**
 * Shortcuts owned by the desktop environment (GNOME/KDE) or window manager.
 * They never reach the webview, so an extension binding one is a silent no-op.
 */
const RESERVED_OS_KEYS: readonly string[] = [
  "Ctrl+Alt+D",
  "Ctrl+Alt+T",
  "Ctrl+Alt+L",
  "Ctrl+Alt+Delete",
  "Alt+F4",
];

export interface ExtensionKeybinding {
  key: string;
  command: string;
}

export interface ExtensionContributions {
  keybindings?: ExtensionKeybinding[];
}

export interface ExtensionManifest {
  id: string;
  name: string;
  version: string;
  apiVersion: string;
  type: ExtensionType;
  description: string;
  publisher: string;
  permissions: string[];
  sha256?: string;
  contributes?: ExtensionContributions;
}

type ChecksumState = "verified" | "unverified" | "unavailable" | "not-provided";

interface InstalledExtension {
  manifest: ExtensionManifest;
  enabled: boolean;
  installedAt: string;
  source: "marketplace" | "local-manifest";
  checksum: ChecksumState;
}

type TabId = "installed" | "marketplace";

type ConflictCode = "id-format" | "duplicate" | "keybinding";

interface ConflictIssue {
  code: ConflictCode;
  message: string;
  conflictingExtensionId: string;
}

interface ManifestParseResult {
  manifest: ExtensionManifest | null;
  errors: string[];
}

const TYPE_CLASS: Record<ExtensionType, string> = {
  "content-pack": "nf-bug-logic",
  "problem-pack": "nf-bug-boundary",
  theme: "nf-bug-closure",
  widget: "nf-bug-memory",
};

const CHECKSUM_LABEL: Record<ChecksumState, string> = {
  verified: "SHA-256 verified against the manifest payload",
  unverified: "SHA-256 declared — marketplace entries are not payload-verified here",
  unavailable: "SHA-256 declared — crypto.subtle unavailable in this runtime",
  "not-provided": "No checksum declared",
};

/**
 * Built-in starter catalogue used immediately on boot and whenever the remote
 * registry is unreachable. Kept in sync with the fields creators must supply.
 */
const FALLBACK_MARKETPLACE: ExtensionManifest[] = [
  {
    id: "nexforge.python-core-pack",
    name: "Python Core Pack",
    version: "1.2.0",
    apiVersion: "1.0.0",
    type: "content-pack",
    description:
      "Curated Academy chapters covering the Python data model, memory behaviour, and standard-library essentials.",
    publisher: "nexforge",
    permissions: ["academy:read", "progress:write"],
    contributes: {
      keybindings: [
        { key: "Ctrl+Alt+R", command: "nexforge.python-core-pack.runExample" },
      ],
    },
  },
  {
    id: "nexforge.dsa-interview-pack",
    name: "DSA Interview Pack",
    version: "2.0.1",
    apiVersion: "1.0.0",
    type: "problem-pack",
    description:
      "One hundred and twenty interview-style problems with hidden test cases, graded difficulty, and editorial notes.",
    publisher: "nexforge",
    permissions: ["catalog:read", "progress:write", "execution:request"],
    contributes: {
      keybindings: [
        { key: "Alt+Shift+D", command: "nexforge.dsa-interview-pack.openPractice" },
      ],
    },
  },
  {
    id: "nexforge.tokyo-night-theme",
    name: "Tokyo Night Theme",
    version: "1.0.0",
    apiVersion: "1.0.0",
    type: "theme",
    description:
      "Storm-tinted dark palette with high-contrast syntax colours for long reading and debugging sessions.",
    publisher: "nexforge",
    permissions: ["theme:write"],
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeKeybinding(key: string): string {
  const parts = key
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== "");
  if (parts.length === 0) return "";
  const keyPart = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1).sort();
  return [...modifiers, keyPart].join("+");
}

const RESERVED_OS_KEY_SET = new Set(RESERVED_OS_KEYS.map(normalizeKeybinding));

/** Non-blocking warnings for shortcuts the desktop environment already owns. */
function findReservedKeyWarnings(manifest: ExtensionManifest): string[] {
  const warnings: string[] = [];
  for (const binding of manifest.contributes?.keybindings ?? []) {
    if (!RESERVED_OS_KEY_SET.has(normalizeKeybinding(binding.key))) continue;
    warnings.push(
      `"${binding.key}" is reserved by the desktop environment (GNOME/KDE) and never reaches NexForge, so "${binding.command}" will not fire. Pick a different shortcut.`,
    );
  }
  return warnings;
}

function compareVersions(a: string, b: string): number {
  const numeric = (value: string) =>
    value.split(/[-+]/, 1)[0].split(".").map((part) => Number.parseInt(part, 10) || 0);
  const left = numeric(a);
  const right = numeric(b);
  for (let index = 0; index < 3; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  const leftPre = a.includes("-");
  const rightPre = b.includes("-");
  if (leftPre && !rightPre) return -1;
  if (!leftPre && rightPre) return 1;
  return a === b ? 0 : a.localeCompare(b);
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function parseManifest(value: unknown): ManifestParseResult {
  if (!isRecord(value)) {
    return { manifest: null, errors: ["Manifest must be a JSON object."] };
  }

  const errors: string[] = [];

  const readString = (field: string): string => {
    const raw = value[field];
    if (typeof raw !== "string" || raw.trim() === "") {
      errors.push(`"${field}" must be a non-empty string.`);
      return "";
    }
    return raw.trim();
  };

  const id = readString("id");
  const name = readString("name");
  const version = readString("version");
  const apiVersion = readString("apiVersion");
  const description = readString("description");
  const publisher = readString("publisher");

  const typeRaw = value.type;
  let type: ExtensionType | null = null;
  if (typeof typeRaw !== "string" || !EXTENSION_TYPE_SET.has(typeRaw)) {
    errors.push(`"type" must be one of: ${EXTENSION_TYPES.join(", ")}.`);
  } else {
    type = typeRaw as ExtensionType;
  }

  const permissions: string[] = [];
  const permissionsRaw = value.permissions;
  if (!Array.isArray(permissionsRaw)) {
    errors.push(`"permissions" must be an array of strings.`);
  } else {
    permissionsRaw.forEach((entry, index) => {
      if (typeof entry !== "string" || entry.trim() === "") {
        errors.push(`"permissions[${index}]" must be a non-empty string.`);
      } else {
        permissions.push(entry.trim());
      }
    });
  }

  let sha256: string | undefined;
  if (value.sha256 !== undefined) {
    if (typeof value.sha256 !== "string" || !SHA256_PATTERN.test(value.sha256)) {
      errors.push(`"sha256" must be 64 lowercase hex characters when provided.`);
    } else {
      sha256 = value.sha256;
    }
  }

  let contributes: ExtensionContributions | undefined;
  if (value.contributes !== undefined) {
    if (!isRecord(value.contributes)) {
      errors.push(`"contributes" must be an object when provided.`);
    } else {
      const keybindingsRaw = value.contributes.keybindings;
      if (keybindingsRaw !== undefined) {
        if (!Array.isArray(keybindingsRaw)) {
          errors.push(`"contributes.keybindings" must be an array when provided.`);
        } else {
          const keybindings: ExtensionKeybinding[] = [];
          keybindingsRaw.forEach((entry, index) => {
            if (!isRecord(entry)) {
              errors.push(`"contributes.keybindings[${index}]" must be an object.`);
              return;
            }
            const key = entry.key;
            const command = entry.command;
            if (typeof key !== "string" || key.trim() === "") {
              errors.push(
                `"contributes.keybindings[${index}].key" must be a non-empty string.`,
              );
              return;
            }
            if (typeof command !== "string" || command.trim() === "") {
              errors.push(
                `"contributes.keybindings[${index}].command" must be a non-empty string.`,
              );
              return;
            }
            keybindings.push({ key: key.trim(), command: command.trim() });
          });

          const unique = new Map<string, ExtensionKeybinding>();
          for (const binding of keybindings) {
            const normalized = normalizeKeybinding(binding.key);
            const existing = unique.get(normalized);
            if (existing) {
              errors.push(
                `"contributes.keybindings" binds "${binding.key}" twice (commands "${existing.command}" and "${binding.command}").`,
              );
            } else {
              unique.set(normalized, binding);
            }
          }

          if (keybindings.length > 0) contributes = { keybindings };
        }
      }
    }
  }

  if (id !== "") {
    if (!EXTENSION_ID_PATTERN.test(id)) {
      errors.push(
        `"id" must be namespaced as "<publisher>.<name>" using lowercase letters, digits and dashes (e.g. "nexforge.python-core-pack").`,
      );
    } else if (publisher !== "" && !id.startsWith(`${publisher}.`)) {
      errors.push(
        `"id" must be namespaced under its publisher — expected "${publisher}.<name>", found "${id}".`,
      );
    }
  }
  if (version !== "" && !SEMVER_PATTERN.test(version)) {
    errors.push(`"version" must be semantic versioning (e.g. "1.2.0").`);
  }
  if (apiVersion !== "" && !SEMVER_PATTERN.test(apiVersion)) {
    errors.push(`"apiVersion" must be semantic versioning (e.g. "1.0.0").`);
  }

  if (errors.length > 0 || type === null) {
    return { manifest: null, errors };
  }

  return {
    manifest: {
      id,
      name,
      version,
      apiVersion,
      type,
      description,
      publisher,
      permissions,
      ...(sha256 ? { sha256 } : {}),
      ...(contributes ? { contributes } : {}),
    },
    errors: [],
  };
}

/** Detects keybinding collisions, including duplicates declared inside the candidate itself. */
function findKeybindingConflicts(
  candidate: ExtensionManifest,
  installed: InstalledExtension[],
): ConflictIssue[] {
  const bindings = candidate.contributes?.keybindings ?? [];
  if (bindings.length === 0) return [];

  const conflicts: ConflictIssue[] = [];
  const own = new Map<string, ExtensionKeybinding>();

  for (const binding of bindings) {
    const normalized = normalizeKeybinding(binding.key);
    const previous = own.get(normalized);
    if (previous) {
      conflicts.push({
        code: "keybinding",
        message: `${candidate.id} declares "${binding.key}" twice (commands "${previous.command}" and "${binding.command}").`,
        conflictingExtensionId: candidate.id,
      });
      continue;
    }
    own.set(normalized, binding);
  }

  for (const entry of installed) {
    if (entry.manifest.id === candidate.id || !entry.enabled) continue;
    for (const binding of entry.manifest.contributes?.keybindings ?? []) {
      const mine = own.get(normalizeKeybinding(binding.key));
      if (!mine) continue;
      conflicts.push({
        code: "keybinding",
        message: `Keybinding "${mine.key}" is already bound by ${entry.manifest.id} (command "${binding.command}"). Disable or uninstall that extension, or pick another shortcut — the binding will not be overwritten silently.`,
        conflictingExtensionId: entry.manifest.id,
      });
    }
  }

  return conflicts;
}

function checkInstallConflicts(
  candidate: ExtensionManifest,
  installed: InstalledExtension[],
): ConflictIssue[] {
  const conflicts: ConflictIssue[] = [];

  if (!EXTENSION_ID_PATTERN.test(candidate.id)) {
    conflicts.push({
      code: "id-format",
      message: `"${candidate.id}" is not a namespaced extension id; expected "<publisher>.<name>" in lowercase kebab-case.`,
      conflictingExtensionId: candidate.id,
    });
  } else if (!candidate.id.startsWith(`${candidate.publisher}.`)) {
    conflicts.push({
      code: "id-format",
      message: `"${candidate.id}" is not namespaced under its publisher — expected "${candidate.publisher}.<name>".`,
      conflictingExtensionId: candidate.id,
    });
  }

  const existing = installed.find((entry) => entry.manifest.id === candidate.id) ?? null;
  if (existing) {
    const order = compareVersions(candidate.version, existing.manifest.version);
    if (existing.manifest.apiVersion !== candidate.apiVersion) {
      conflicts.push({
        code: "duplicate",
        message: `Version conflict: ${candidate.id} is installed at v${existing.manifest.version} (API ${existing.manifest.apiVersion}) while this build targets API ${candidate.apiVersion}. Uninstall the installed copy first.`,
        conflictingExtensionId: existing.manifest.id,
      });
    } else if (order <= 0) {
      conflicts.push({
        code: "duplicate",
        message:
          order === 0
            ? `${candidate.id} v${candidate.version} is already installed.`
            : `Version conflict: ${candidate.id} v${candidate.version} is older than the installed v${existing.manifest.version}.`,
        conflictingExtensionId: existing.manifest.id,
      });
    }
  }

  conflicts.push(...findKeybindingConflicts(candidate, installed));
  return conflicts;
}

function checkEnableConflicts(
  extension: InstalledExtension,
  installed: InstalledExtension[],
): ConflictIssue[] {
  const conflicts: ConflictIssue[] = [];

  if (!EXTENSION_ID_PATTERN.test(extension.manifest.id)) {
    conflicts.push({
      code: "id-format",
      message: `"${extension.manifest.id}" is not a namespaced extension id; reinstall it from a valid manifest.`,
      conflictingExtensionId: extension.manifest.id,
    });
  }

  const duplicate = installed.find(
    (entry) =>
      entry !== extension && entry.manifest.id === extension.manifest.id,
  );
  if (duplicate) {
    conflicts.push({
      code: "duplicate",
      message: `Duplicate install detected for ${extension.manifest.id}; uninstall one copy before enabling.`,
      conflictingExtensionId: duplicate.manifest.id,
    });
  }

  conflicts.push(...findKeybindingConflicts(extension.manifest, installed));
  return conflicts;
}

function extractRegistryManifests(payload: unknown): {
  manifests: ExtensionManifest[];
  skipped: number;
} {
  let entries: unknown[] = [];
  if (Array.isArray(payload)) {
    entries = payload;
  } else if (isRecord(payload) && Array.isArray(payload.extensions)) {
    entries = payload.extensions;
  } else if (isRecord(payload) && Array.isArray(payload.plugins)) {
    entries = payload.plugins;
  } else {
    throw new Error(
      'Registry must be a JSON array or an object with an "extensions" array.',
    );
  }

  const manifests: ExtensionManifest[] = [];
  let skipped = 0;
  for (const entry of entries) {
    const candidate =
      isRecord(entry) && isRecord(entry.manifest) ? entry.manifest : entry;
    const { manifest } = parseManifest(candidate);
    if (manifest) {
      manifests.push(manifest);
    } else {
      skipped += 1;
    }
  }
  return { manifests, skipped };
}

function describeRegistryError(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") {
    return "The registry request timed out.";
  }
  if (error instanceof Error && error.message !== "") {
    return error.message;
  }
  return "The registry could not be reached.";
}

async function sha256Hex(text: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  try {
    const bytes = new TextEncoder().encode(text);
    const digest = await subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

function loadInstalled(): InstalledExtension[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const records: InstalledExtension[] = [];
    for (const entry of parsed) {
      if (!isRecord(entry)) continue;
      const { manifest } = parseManifest(entry.manifest);
      if (!manifest) continue;
      const checksum =
        entry.checksum === "verified" ||
        entry.checksum === "unverified" ||
        entry.checksum === "unavailable"
          ? entry.checksum
          : "not-provided";
      records.push({
        manifest,
        enabled: entry.enabled === true,
        installedAt:
          typeof entry.installedAt === "string"
            ? entry.installedAt
            : new Date().toISOString(),
        source: entry.source === "local-manifest" ? "local-manifest" : "marketplace",
        checksum,
      });
    }
    return records;
  } catch {
    return [];
  }
}

function loadRegistryUrl(): string {
  try {
    return window.localStorage.getItem(REGISTRY_STORAGE_KEY) ?? DEFAULT_REGISTRY_URL;
  } catch {
    return DEFAULT_REGISTRY_URL;
  }
}

function matchesQuery(manifest: ExtensionManifest, query: string): boolean {
  return [manifest.id, manifest.name, manifest.description, manifest.type, manifest.publisher]
    .some((value) => value.toLowerCase().includes(query));
}

export default function Extensions() {
  const [tab, setTab] = useState<TabId>("installed");
  const [installed, setInstalled] = useState<InstalledExtension[]>(loadInstalled);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [permsOpen, setPermsOpen] = useState(false);
  const [pendingUninstallId, setPendingUninstallId] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [manifestText, setManifestText] = useState("");
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);

  const [registryUrl, setRegistryUrl] = useState<string>(loadRegistryUrl);
  const [registryDraft, setRegistryDraft] = useState<string>(loadRegistryUrl);
  const [registryRequest, setRegistryRequest] = useState(0);
  const [registry, setRegistry] = useState<ExtensionManifest[]>(FALLBACK_MARKETPLACE);
  const [registryLoading, setRegistryLoading] = useState(true);
  const [registryError, setRegistryError] = useState<string | null>(null);
  const [registryWarning, setRegistryWarning] = useState<string | null>(null);
  const [usingFallback, setUsingFallback] = useState(false);

  // Persist installed extensions, then notify the shell. Emitting from this
  // effect guarantees listeners re-read the freshly written extension set.
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(installed));
    } catch {
      // Storage may be unavailable (private mode); the in-memory list still works.
    }
    window.dispatchEvent(new Event(EXTENSIONS_CHANGED_EVENT));
  }, [installed]);

  // Persist the configured registry URL.
  useEffect(() => {
    try {
      window.localStorage.setItem(REGISTRY_STORAGE_KEY, registryUrl);
    } catch {
      // Ignore storage failures.
    }
  }, [registryUrl]);

  // Fetch the marketplace registry with a graceful offline fallback.
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);

    setRegistryLoading(true);
    setRegistryError(null);
    setRegistryWarning(null);

    fetch(registryUrl, { signal: controller.signal, headers: { Accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Registry responded with HTTP ${response.status}.`);
        }
        const payload: unknown = await response.json();
        const { manifests, skipped } = extractRegistryManifests(payload);
        if (manifests.length === 0) {
          throw new Error("Registry contains no valid extension manifests.");
        }
        if (!active) return;
        setRegistry(manifests);
        setUsingFallback(false);
        if (skipped > 0) {
          setRegistryWarning(
            `${skipped} registry ${skipped === 1 ? "entry was" : "entries were"} skipped because the manifest failed validation.`,
          );
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRegistry(FALLBACK_MARKETPLACE);
        setUsingFallback(true);
        setRegistryError(describeRegistryError(error));
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (active) setRegistryLoading(false);
      });

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [registryUrl, registryRequest]);

  // Keep the selection pointing at something that exists in the active tab.
  useEffect(() => {
    const pool =
      tab === "installed"
        ? installed.map((entry) => entry.manifest.id)
        : registry.map((manifest) => manifest.id);
    if (selectedId !== null && pool.includes(selectedId)) return;
    setSelectedId(pool[0] ?? null);
  }, [tab, installed, registry, selectedId]);

  // Reset transient UI state when the user navigates.
  useEffect(() => {
    setPermsOpen(false);
    setPendingUninstallId(null);
  }, [selectedId, tab]);

  // Auto-dismiss status messages.
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 6000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const filterText = search.trim().toLowerCase();
  const visibleInstalled = useMemo(
    () =>
      filterText === ""
        ? installed
        : installed.filter((entry) => matchesQuery(entry.manifest, filterText)),
    [installed, filterText],
  );
  const visibleMarketplace = useMemo(
    () =>
      filterText === ""
        ? registry
        : registry.filter((manifest) => matchesQuery(manifest, filterText)),
    [registry, filterText],
  );

  const installedById = useMemo(() => {
    const map = new Map<string, InstalledExtension>();
    installed.forEach((entry) => map.set(entry.manifest.id, entry));
    return map;
  }, [installed]);

  const currentInstalled =
    tab === "installed"
      ? installed.find((entry) => entry.manifest.id === selectedId) ?? null
      : null;
  const currentMarketEntry =
    tab === "marketplace"
      ? registry.find((manifest) => manifest.id === selectedId) ?? null
      : null;

  const installPreview = useMemo(
    () => (currentMarketEntry ? checkInstallConflicts(currentMarketEntry, installed) : []),
    [currentMarketEntry, installed],
  );

  const enablePreview = useMemo(
    () =>
      currentInstalled && !currentInstalled.enabled
        ? checkEnableConflicts(currentInstalled, installed)
        : [],
    [currentInstalled, installed],
  );

  const importPreview = useMemo<ManifestParseResult | null>(() => {
    if (manifestText.trim() === "") return null;
    let payload: unknown;
    try {
      payload = JSON.parse(manifestText);
    } catch (error) {
      return {
        manifest: null,
        errors: [
          `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
        ],
      };
    }
    const parsed = parseManifest(payload);
    if (!parsed.manifest) return parsed;
    const conflicts = checkInstallConflicts(parsed.manifest, installed);
    return {
      manifest: parsed.manifest,
      errors: conflicts.map((conflict) => conflict.message),
    };
  }, [manifestText, installed]);

  function commitRegistryUrl(override?: string) {
    const next = (override ?? registryDraft).trim() || DEFAULT_REGISTRY_URL;
    setRegistryDraft(next);
    setRegistryUrl(next);
    setRegistryRequest((count) => count + 1);
  }

  async function installManifest(
    manifest: ExtensionManifest,
    raw: string | null,
    source: InstalledExtension["source"],
  ): Promise<boolean> {
    const conflicts = checkInstallConflicts(manifest, installed);
    if (conflicts.length > 0) {
      setFlash({ kind: "error", text: conflicts[0].message });
      return false;
    }

    let checksum: ChecksumState = manifest.sha256 ? "unverified" : "not-provided";
    if (raw !== null && manifest.sha256) {
      const digest = await sha256Hex(raw);
      if (digest === null) {
        checksum = "unavailable";
      } else if (digest !== manifest.sha256) {
        setFlash({
          kind: "error",
          text: `Checksum mismatch for ${manifest.id}: the manifest declares ${manifest.sha256.slice(0, 12)}… but the payload hashes to ${digest.slice(0, 12)}…. Nothing was installed.`,
        });
        return false;
      } else {
        checksum = "verified";
      }
    }

    const record: InstalledExtension = {
      manifest,
      enabled: true,
      installedAt: new Date().toISOString(),
      source,
      checksum,
    };

    setInstalled((previous) => {
      const index = previous.findIndex(
        (entry) => entry.manifest.id === manifest.id,
      );
      if (index === -1) return [...previous, record];
      const next = [...previous];
      next[index] = record;
      return next;
    });
    setSelectedId(manifest.id);
    setFlash({
      kind: "ok",
      text: `${manifest.name} v${manifest.version} installed and enabled.`,
    });
    return true;
  }

  function toggleExtension(id: string) {
    const record = installed.find((entry) => entry.manifest.id === id);
    if (!record) return;

    if (record.enabled) {
      setInstalled((previous) =>
        previous.map((entry) =>
          entry.manifest.id === id ? { ...entry, enabled: false } : entry,
        ),
      );
      setFlash({ kind: "ok", text: `${record.manifest.name} disabled.` });
      return;
    }

    const conflicts = checkEnableConflicts(record, installed);
    if (conflicts.length > 0) {
      setFlash({ kind: "error", text: conflicts[0].message });
      return;
    }

    setInstalled((previous) =>
      previous.map((entry) =>
        entry.manifest.id === id ? { ...entry, enabled: true } : entry,
      ),
    );
    setFlash({ kind: "ok", text: `${record.manifest.name} enabled.` });
  }

  function uninstall(id: string) {
    if (pendingUninstallId !== id) {
      setPendingUninstallId(id);
      return;
    }
    const record = installed.find((entry) => entry.manifest.id === id);
    setInstalled((previous) =>
      previous.filter((entry) => entry.manifest.id !== id),
    );
    setPendingUninstallId(null);
    if (record) {
      setFlash({ kind: "ok", text: `${record.manifest.name} uninstalled.` });
    }
  }

  async function handleMarketplaceInstall(manifest: ExtensionManifest) {
    if (installing !== null) return;
    setInstalling(manifest.id);
    try {
      await installManifest(manifest, null, "marketplace");
    } finally {
      setInstalling(null);
    }
  }

  async function handleLocalInstall() {
    const preview = importPreview;
    if (!preview || !preview.manifest || preview.errors.length > 0) return;
    setInstalling("local");
    try {
      const installedOk = await installManifest(
        preview.manifest,
        manifestText,
        "local-manifest",
      );
      if (installedOk) {
        setImportOpen(false);
        setManifestText("");
        setImportFileName(null);
      }
    } finally {
      setInstalling(null);
    }
  }

  function handleManifestFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 512 * 1024) {
      setFlash({
        kind: "error",
        text: `${file.name} is larger than 512 KB; manifests should be a few kilobytes.`,
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setManifestText(typeof reader.result === "string" ? reader.result : "");
      setImportFileName(file.name);
    };
    reader.onerror = () => {
      setFlash({ kind: "error", text: `Could not read ${file.name}.` });
    };
    reader.readAsText(file);
  }

  function renderReservedKeyWarning(manifest: ExtensionManifest) {
    const warnings = findReservedKeyWarnings(manifest);
    if (warnings.length === 0) return null;
    return (
      <div
        className="nf-arena-callout"
        style={{ borderLeftColor: "var(--nf-accent-amber)" }}
      >
        <span className="nf-arena-callout-title">
          Desktop-reserved shortcut · {warnings.length} warning
          {warnings.length === 1 ? "" : "s"}
        </span>
        {warnings.map((warning) => (
          <p key={warning}>{warning}</p>
        ))}
      </div>
    );
  }

  function renderInstalledCard(record: InstalledExtension) {
    const { manifest } = record;
    return (
      <button
        key={manifest.id}
        className={`nf-arena-item ${
          !importOpen && selectedId === manifest.id ? "active" : ""
        }`}
        onClick={() => {
          setImportOpen(false);
          setSelectedId(manifest.id);
        }}
      >
        <span className="nf-arena-item-top">
          <span className="nf-arena-item-title">{manifest.name}</span>
          <span className="nf-badge">v{manifest.version}</span>
        </span>
        <span className="nf-arena-meta">
          <span className={`nf-bug ${TYPE_CLASS[manifest.type]}`}>
            {manifest.type}
          </span>
          <span className={`nf-badge ${record.enabled ? "done" : "wip"}`}>
            {record.enabled ? "Enabled" : "Disabled"}
          </span>
        </span>
        <span className="nf-arena-note nf-mono">{manifest.id}</span>
      </button>
    );
  }

  function renderMarketCard(manifest: ExtensionManifest) {
    const existing = installedById.get(manifest.id);
    return (
      <button
        key={manifest.id}
        className={`nf-arena-item ${
          !importOpen && selectedId === manifest.id ? "active" : ""
        }`}
        onClick={() => {
          setImportOpen(false);
          setSelectedId(manifest.id);
        }}
      >
        <span className="nf-arena-item-top">
          <span className="nf-arena-item-title">{manifest.name}</span>
          <span className="nf-badge">v{manifest.version}</span>
        </span>
        <span className="nf-arena-meta">
          <span className={`nf-bug ${TYPE_CLASS[manifest.type]}`}>
            {manifest.type}
          </span>
          {existing ? (
            <span className="nf-badge done">Installed</span>
          ) : (
            <span className="nf-badge">Not installed</span>
          )}
        </span>
        <span className="nf-arena-note nf-mono">{manifest.id}</span>
      </button>
    );
  }

  function renderInstalledDetail(record: InstalledExtension) {
    const { manifest } = record;
    const keybindings = manifest.contributes?.keybindings ?? [];
    const uninstallArmed = pendingUninstallId === manifest.id;

    return (
      <>
        <header className="nf-arena-head">
          <div>
            <h1>{manifest.name}</h1>
            <div className="nf-arena-meta">
              <span className={`nf-bug ${TYPE_CLASS[manifest.type]}`}>
                {manifest.type}
              </span>
              <span className="nf-badge">v{manifest.version}</span>
              <span className={`nf-badge ${record.enabled ? "done" : "wip"}`}>
                {record.enabled ? "Enabled" : "Disabled"}
              </span>
              <span className="nf-badge">API {manifest.apiVersion}</span>
            </div>
          </div>
          <div className="nf-arena-actions">
            <button className="nf-run" onClick={() => toggleExtension(manifest.id)}>
              {record.enabled ? "Disable" : "Enable"}
            </button>
            <button className="nf-reset" onClick={() => uninstall(manifest.id)}>
              {uninstallArmed ? "Confirm uninstall" : "Uninstall"}
            </button>
          </div>
        </header>

        <p className="nf-arena-note">
          <span className="nf-mono">{manifest.id}</span> · {manifest.publisher} ·
          installed {formatTimestamp(record.installedAt)} ·{" "}
          {record.source === "local-manifest" ? "local manifest" : "marketplace"}
        </p>

        <p className="nf-reader-p">{manifest.description}</p>

        {renderReservedKeyWarning(manifest)}

        {enablePreview.length > 0 && (
          <div className="nf-arena-callout">
            <span className="nf-arena-callout-title">Cannot enable yet</span>
            {enablePreview.map((conflict) => (
              <p key={`${conflict.code}-${conflict.message}`}>{conflict.message}</p>
            ))}
          </div>
        )}

        <div className="nf-card">
          <span className="nf-academy-callout-title">
            Permissions · {manifest.permissions.length}
          </span>
          <button
            className="nf-hint-toggle"
            onClick={() => setPermsOpen((open) => !open)}
            aria-expanded={permsOpen}
          >
            {permsOpen ? "Hide permissions" : "View permissions"}
          </button>
          {permsOpen && (
            <pre className="nf-arena-output">
              {manifest.permissions.length === 0
                ? "This extension requests no permissions."
                : manifest.permissions.map((permission) => `• ${permission}`).join("\n")}
            </pre>
          )}
        </div>

        {keybindings.length > 0 && (
          <div className="nf-card">
            <span className="nf-academy-callout-title">Keybindings</span>
            <pre className="nf-arena-output">
              {keybindings.map((binding) => `${binding.key} → ${binding.command}`).join("\n")}
            </pre>
          </div>
        )}

        <p className="nf-arena-note">
          Integrity · {CHECKSUM_LABEL[record.checksum]}
          {manifest.sha256 ? ` · ${manifest.sha256}` : ""}
        </p>
      </>
    );
  }

  function renderMarketDetail(manifest: ExtensionManifest) {
    const keybindings = manifest.contributes?.keybindings ?? [];
    const blocked = installPreview.length > 0;
    const existing = installedById.get(manifest.id) ?? null;

    return (
      <>
        <header className="nf-arena-head">
          <div>
            <h1>{manifest.name}</h1>
            <div className="nf-arena-meta">
              <span className={`nf-bug ${TYPE_CLASS[manifest.type]}`}>
                {manifest.type}
              </span>
              <span className="nf-badge">v{manifest.version}</span>
              <span className="nf-badge">API {manifest.apiVersion}</span>
              <span className="nf-badge">{manifest.publisher}</span>
              {existing && <span className="nf-badge done">Installed</span>}
            </div>
          </div>
          <div className="nf-arena-actions">
            <button
              className="nf-run"
              disabled={blocked || installing !== null}
              onClick={() => handleMarketplaceInstall(manifest)}
            >
              {installing === manifest.id
                ? "Installing…"
                : existing
                  ? "Reinstall / Update"
                  : "Install"}
            </button>
          </div>
        </header>

        <p className="nf-arena-note nf-mono">{manifest.id}</p>
        <p className="nf-reader-p">{manifest.description}</p>

        <div
          className="nf-arena-callout"
          style={
            blocked ? undefined : { borderLeftColor: "var(--nf-accent-green)" }
          }
        >
          <span className="nf-arena-callout-title">
            Conflict checker · {blocked ? `${installPreview.length} blocking issue${installPreview.length === 1 ? "" : "s"}` : "pass"}
          </span>
          {blocked ? (
            installPreview.map((conflict) => (
              <p key={`${conflict.code}-${conflict.message}`}>{conflict.message}</p>
            ))
          ) : (
            <p>
              Namespaced id, version and keybindings are compatible with every
              installed extension.
            </p>
          )}
        </div>

        {renderReservedKeyWarning(manifest)}

        <div className="nf-card">
          <span className="nf-academy-callout-title">
            Permissions · {manifest.permissions.length}
          </span>
          <pre className="nf-arena-output">
            {manifest.permissions.length === 0
              ? "This extension requests no permissions."
              : manifest.permissions.map((permission) => `• ${permission}`).join("\n")}
          </pre>
        </div>

        {keybindings.length > 0 && (
          <div className="nf-card">
            <span className="nf-academy-callout-title">Keybindings</span>
            <pre className="nf-arena-output">
              {keybindings.map((binding) => `${binding.key} → ${binding.command}`).join("\n")}
            </pre>
          </div>
        )}

        {manifest.sha256 && (
          <p className="nf-arena-note">
            Declared SHA-256 · <span className="nf-mono">{manifest.sha256}</span>
          </p>
        )}
      </>
    );
  }

  function renderImporter() {
    const preview = importPreview;
    const previewManifest = preview?.manifest ?? null;
    const previewErrors = preview?.errors ?? [];
    const ready = previewManifest !== null && previewErrors.length === 0;

    return (
      <>
        <header className="nf-arena-head">
          <div>
            <h1>Install from manifest JSON</h1>
            <p className="nf-prompt">
              Paste a <code className="nf-inline-code">nexforge-ext.json</code>{" "}
              payload or load it from disk. Manifests are schema-checked and
              conflict-checked locally before anything is installed, so creators
              can test offline before opening a PR against the GitHub registry.
            </p>
          </div>
          <div className="nf-arena-actions">
            <label
              className="nf-topbar-btn"
              style={{ display: "inline-flex", alignItems: "center", cursor: "pointer" }}
            >
              Load file
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleManifestFile}
                style={{ display: "none" }}
              />
            </label>
            <button
              className="nf-reset"
              onClick={() => {
                setImportOpen(false);
                setManifestText("");
                setImportFileName(null);
              }}
            >
              Close
            </button>
          </div>
        </header>

        {importFileName && (
          <p className="nf-arena-note">
            Loaded <span className="nf-mono">{importFileName}</span>
          </p>
        )}

        <textarea
          className="nf-mentor-input"
          value={manifestText}
          onChange={(event) => setManifestText(event.target.value)}
          spellCheck={false}
          aria-label="Extension manifest JSON"
          placeholder={
            '{\n  "id": "you.my-pack",\n  "name": "My Pack",\n  "version": "0.1.0",\n  "apiVersion": "1.0.0",\n  "type": "content-pack",\n  "description": "Local test build",\n  "publisher": "you",\n  "permissions": []\n}'
          }
        />

        {previewErrors.length > 0 && (
          <div className="nf-arena-callout">
            <span className="nf-arena-callout-title">
              Manifest rejected · {previewErrors.length} issue
              {previewErrors.length === 1 ? "" : "s"}
            </span>
            <ul className="nf-progress-block" style={{ margin: 0, paddingLeft: 18 }}>
              {previewErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        )}

        {ready && previewManifest && (
          <div
            className="nf-arena-callout"
            style={{ borderLeftColor: "var(--nf-accent-green)" }}
          >
            <span className="nf-arena-callout-title">Ready to install</span>
            <p>
              <strong>{previewManifest.name}</strong> v{previewManifest.version} ·{" "}
              {previewManifest.type} · <span className="nf-mono">{previewManifest.id}</span>
            </p>
            {previewManifest.contributes?.keybindings?.length ? (
              <p>
                Declares {previewManifest.contributes.keybindings.length} keybinding
                {previewManifest.contributes.keybindings.length === 1 ? "" : "s"} — checked
                against enabled extensions.
              </p>
            ) : null}
          </div>
        )}

        {previewManifest && renderReservedKeyWarning(previewManifest)}

        <div className="nf-arena-actions">
          <button
            className="nf-run"
            disabled={!ready || installing !== null}
            onClick={handleLocalInstall}
          >
            {installing === "local" ? "Installing…" : "Validate & Install"}
          </button>
          <button
            className="nf-reset"
            disabled={manifestText === ""}
            onClick={() => {
              setManifestText("");
              setImportFileName(null);
            }}
          >
            Clear
          </button>
        </div>
      </>
    );
  }

  function renderEmpty(mode: TabId) {
    return (
      <div className="nf-reader-empty">
        <h1>{mode === "installed" ? "No extension installed" : "Nothing selected"}</h1>
        <p className="nf-prompt">
          {mode === "installed"
            ? "Browse the Marketplace tab to install a pack, or paste a local manifest to test your own extension offline."
            : "Pick a pack from the list to inspect its permissions, keybindings, and installation conflicts."}
        </p>
      </div>
    );
  }

  return (
    <div className="nf-arena">
      <aside className="nf-arena-list" aria-label="Extension lists">
        <div className="nf-segmented" role="tablist" aria-label="Extension views">
          <button
            role="tab"
            aria-selected={tab === "installed"}
            className={`nf-segment ${tab === "installed" ? "active" : ""}`}
            onClick={() => {
              setTab("installed");
              setImportOpen(false);
            }}
          >
            Installed · {installed.length}
          </button>
          <button
            role="tab"
            aria-selected={tab === "marketplace"}
            className={`nf-segment ${tab === "marketplace" ? "active" : ""}`}
            onClick={() => {
              setTab("marketplace");
              setImportOpen(false);
            }}
          >
            Marketplace
          </button>
        </div>

        <input
          className="nf-search"
          type="search"
          placeholder="Search extensions"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Search extensions"
        />

        <button
          className="nf-reset"
          onClick={() => {
            setTab("installed");
            setImportOpen(true);
          }}
        >
          ＋ Install from manifest JSON
        </button>

        {flash && (
          <div
            className={flash.kind === "error" ? "nf-error" : "nf-hint"}
            role="status"
          >
            {flash.text}
          </div>
        )}

        {tab === "marketplace" && registryLoading && (
          <p className="nf-muted">Loading registry…</p>
        )}
        {tab === "marketplace" && registryError && (
          <div className="nf-hint" role="status">
            <strong>Offline fallback.</strong> {registryError} Showing the three
            built-in starter packs.
          </div>
        )}
        {tab === "marketplace" && registryWarning && (
          <p className="nf-muted">{registryWarning}</p>
        )}

        <div className="nf-arena-list-head">
          <span>{tab === "installed" ? "Installed" : "Marketplace"}</span>
          <span>
            {tab === "installed"
              ? `${installed.filter((entry) => entry.enabled).length} enabled`
              : usingFallback
                ? "built-in packs"
                : `${visibleMarketplace.length} packs`}
          </span>
        </div>

        {tab === "installed" ? (
          visibleInstalled.length === 0 ? (
            <p className="nf-muted nf-empty">
              No installed extensions yet. Open the Marketplace tab or install a
              local manifest.
            </p>
          ) : (
            visibleInstalled.map(renderInstalledCard)
          )
        ) : visibleMarketplace.length === 0 ? (
          <p className="nf-muted nf-empty">
            No marketplace entries match “{search}”.
          </p>
        ) : (
          visibleMarketplace.map(renderMarketCard)
        )}

        {tab === "marketplace" && (
          <div className="nf-filters">
            <label className="nf-field">
              <span className="nf-field-label">Registry URL</span>
              <input
                className="nf-input"
                value={registryDraft}
                onChange={(event) => setRegistryDraft(event.target.value)}
                onBlur={() => {
                  if (registryDraft.trim() !== registryUrl) commitRegistryUrl();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commitRegistryUrl();
                }}
                spellCheck={false}
                aria-label="Extension registry URL"
              />
            </label>
            <div className="nf-arena-actions">
              <button
                className="nf-reset"
                onClick={() => commitRegistryUrl()}
                disabled={registryLoading}
              >
                {registryLoading ? "Refreshing…" : "Refresh registry"}
              </button>
              <button
                className="nf-reset"
                onClick={() => commitRegistryUrl(DEFAULT_REGISTRY_URL)}
              >
                Reset URL
              </button>
            </div>
          </div>
        )}
      </aside>

      <section className="nf-arena-reader" aria-label="Extension details">
        {importOpen ? (
          renderImporter()
        ) : tab === "installed" ? (
          currentInstalled ? (
            renderInstalledDetail(currentInstalled)
          ) : (
            renderEmpty("installed")
          )
        ) : currentMarketEntry ? (
          renderMarketDetail(currentMarketEntry)
        ) : (
          renderEmpty("marketplace")
        )}
      </section>
    </div>
  );
}
