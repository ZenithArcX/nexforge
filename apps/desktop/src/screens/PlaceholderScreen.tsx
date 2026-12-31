interface PlaceholderScreenProps {
  title: string;
  summary: string;
  items: string[];
  onOpenPractice: () => void;
}

/** Honest empty state for modules that are not built yet. */
export default function PlaceholderScreen({
  title,
  summary,
  items,
  onOpenPractice,
}: PlaceholderScreenProps) {
  return (
    <div className="nf-placeholder">
      <header className="nf-placeholder-head">
        <span className="nf-placeholder-badge">Planned</span>
        <h1>{title}</h1>
        <p className="nf-muted">{summary}</p>
      </header>

      <section className="nf-card">
        <h2 className="nf-card-title">What belongs here</h2>
        <ul className="nf-placeholder-list">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <div>
        <button className="nf-topbar-run" onClick={onOpenPractice}>
          Open Practice Lab
        </button>
      </div>
    </div>
  );
}
