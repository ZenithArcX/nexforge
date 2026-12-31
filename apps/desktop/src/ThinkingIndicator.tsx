import { useEffect, useState } from "react";

/** Status lines shown while a mentor request is in flight. */
const DEFAULT_PHRASES = [
  "Warming up the local model…",
  "Tracing stack frames…",
  "Drafting a runnable example…",
  "Polishing the sarcasm…",
] as const;

/** How long each status line stays on screen, in milliseconds. */
const PHRASE_INTERVAL_MS = 2500;

interface ThinkingIndicatorProps {
  /** Status lines cycled while waiting; defaults to the mentor phrases. */
  phrases?: readonly string[];
  /** Accessible label announced to screen readers. */
  label?: string;
}

/**
 * Pure-CSS loading widget shown while an AI request is in flight.
 *
 * The dots bounce, a gradient bar slides, and the status line rotates on a
 * timer (animation only — no assets and no extra dependencies). All motion is
 * disabled under `prefers-reduced-motion`.
 */
export default function ThinkingIndicator({
  phrases = DEFAULT_PHRASES,
  label = "The mentor is thinking",
}: ThinkingIndicatorProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    setStep(0);
    if (phrases.length <= 1) return;
    const timer = window.setInterval(
      () => setStep((current) => (current + 1) % phrases.length),
      PHRASE_INTERVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, [phrases]);

  const phrase = phrases[step % phrases.length] ?? phrases[0] ?? "Thinking…";

  return (
    <div className="nf-thinking" role="status" aria-live="polite" aria-label={label}>
      <div className="nf-thinking-line">
        <span className="nf-thinking-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span key={step} className="nf-thinking-text">
          {phrase}
        </span>
      </div>
      <span className="nf-thinking-bar" aria-hidden="true">
        <span />
      </span>
    </div>
  );
}
