import type { StudioSettings } from "../types";

interface SettingsProps {
  settings: StudioSettings;
  onChange: (patch: Partial<StudioSettings>) => void;
  onReset: () => void;
}

/** P0 preferences screen backed by `nexforge_settings_v1`. */
export default function Settings({ settings, onChange, onReset }: SettingsProps) {
  return (
    <div className="nf-settings">
      <header className="nf-settings-head">
        <div>
          <h1>Settings</h1>
          <p className="nf-muted">
            Preferences are stored locally under{" "}
            <code className="nf-inline-code">nexforge_settings_v1</code>.
          </p>
        </div>
        <button className="nf-topbar-btn" onClick={onReset}>
          Reset preferences
        </button>
      </header>

      <section className="nf-card">
        <h2 className="nf-card-title">Appearance</h2>
        <div className="nf-field">
          <span className="nf-field-label">Theme</span>
          <div className="nf-pills">
            <button
              className={`nf-pill ${settings.theme === "dark" ? "active" : ""}`}
              onClick={() => onChange({ theme: "dark" })}
            >
              Dark
            </button>
            <button
              className={`nf-pill ${settings.theme === "light" ? "active" : ""}`}
              onClick={() => onChange({ theme: "light" })}
            >
              Light
            </button>
          </div>
        </div>
      </section>

      <section className="nf-card">
        <h2 className="nf-card-title">Editor</h2>
        <label className="nf-field" htmlFor="nf-font-size">
          <span className="nf-field-label">Font size · {settings.editorFontSize}px</span>
          <input
            id="nf-font-size"
            className="nf-range"
            type="range"
            min={12}
            max={20}
            step={1}
            value={settings.editorFontSize}
            onChange={(event) => onChange({ editorFontSize: Number(event.target.value) })}
          />
        </label>
        <div className="nf-field">
          <span className="nf-field-label">Tab size</span>
          <div className="nf-pills">
            <button
              className={`nf-pill ${settings.tabSize === 2 ? "active" : ""}`}
              onClick={() => onChange({ tabSize: 2 })}
            >
              2 spaces
            </button>
            <button
              className={`nf-pill ${settings.tabSize === 4 ? "active" : ""}`}
              onClick={() => onChange({ tabSize: 4 })}
            >
              4 spaces
            </button>
          </div>
        </div>
      </section>

      <section className="nf-card">
        <h2 className="nf-card-title">AI Mentor</h2>
        <div className="nf-field">
          <span className="nf-field-label">Provider</span>
          <div className="nf-pills">
            <button
              className={`nf-pill ${settings.aiProvider === "ollama" ? "active" : ""}`}
              onClick={() =>
                onChange({ aiProvider: "ollama", aiEndpoint: "http://localhost:11434" })
              }
            >
              Ollama (local)
            </button>
            <button
              className={`nf-pill ${
                settings.aiProvider === "openai_compatible" ? "active" : ""
              }`}
              onClick={() => onChange({ aiProvider: "openai_compatible" })}
            >
              OpenAI-compatible API
            </button>
          </div>
        </div>
        <label className="nf-field" htmlFor="nf-ai-endpoint">
          <span className="nf-field-label">
            Endpoint URL
            {settings.aiProvider === "ollama" ? " · base URL, no /api suffix" : " · base URL, no /chat/completions suffix"}
          </span>
          <input
            id="nf-ai-endpoint"
            className="nf-input"
            type="url"
            value={settings.aiEndpoint}
            placeholder={
              settings.aiProvider === "ollama"
                ? "http://localhost:11434"
                : "https://api.openai.com/v1"
            }
            onChange={(event) => onChange({ aiEndpoint: event.target.value })}
            spellCheck={false}
          />
        </label>
        <label className="nf-field" htmlFor="nf-ai-model">
          <span className="nf-field-label">Model</span>
          <input
            id="nf-ai-model"
            className="nf-input"
            type="text"
            value={settings.aiModel}
            placeholder={settings.aiProvider === "ollama" ? "llama3.2" : "gpt-4o-mini"}
            onChange={(event) => onChange({ aiModel: event.target.value })}
            spellCheck={false}
          />
        </label>
        {settings.aiProvider === "openai_compatible" && (
          <label className="nf-field" htmlFor="nf-ai-key">
            <span className="nf-field-label">API key · stored locally, never logged</span>
            <input
              id="nf-ai-key"
              className="nf-input"
              type="password"
              autoComplete="off"
              value={settings.aiApiKey}
              placeholder="sk-..."
              onChange={(event) => onChange({ aiApiKey: event.target.value })}
              spellCheck={false}
            />
          </label>
        )}
        <p className="nf-muted nf-home-note">
          The mentor sends prompts straight to your configured server from this machine.
          Nothing else leaves the box.
        </p>
      </section>
    </div>
  );
}
