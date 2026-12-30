//! Internal event types and a lightweight event sink contract for NexForge.

use std::sync::Mutex;

/// Lifecycle events emitted by NexForge engine components.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AppEvent {
    /// A managed runtime reported a new status.
    RuntimeStatusChanged { runtime_id: String, status: String },
    /// A job began executing.
    ExecutionStarted { job_id: String },
    /// A job finished with the given exit code.
    ExecutionFinished { job_id: String, exit_code: i32 },
    /// A learning lesson was completed.
    LessonCompleted { lesson_id: String },
}

/// Receives [`AppEvent`]s from engine components.
pub trait EventSink {
    /// Records or forwards a single event.
    fn emit(&self, event: AppEvent);
}

/// Simple [`EventSink`] that collects events in memory.
///
/// Intended for tests and early wiring; it preserves emission order.
#[derive(Debug, Default)]
pub struct InMemoryEventSink {
    events: Mutex<Vec<AppEvent>>,
}

impl InMemoryEventSink {
    /// Creates an empty sink.
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns a cloned snapshot of all events emitted so far.
    pub fn events(&self) -> Vec<AppEvent> {
        self.events
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }
}

impl EventSink for InMemoryEventSink {
    fn emit(&self, event: AppEvent) {
        self.events
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_sink_starts_empty() {
        let sink = InMemoryEventSink::new();

        assert!(sink.events().is_empty());
    }

    #[test]
    fn emitted_events_preserve_order() {
        let sink = InMemoryEventSink::new();

        let events = vec![
            AppEvent::RuntimeStatusChanged {
                runtime_id: "python-3.14".to_string(),
                status: "ready".to_string(),
            },
            AppEvent::ExecutionStarted {
                job_id: "job-1".to_string(),
            },
            AppEvent::ExecutionFinished {
                job_id: "job-1".to_string(),
                exit_code: 0,
            },
            AppEvent::LessonCompleted {
                lesson_id: "lesson-1".to_string(),
            },
        ];

        for event in &events {
            sink.emit(event.clone());
        }

        assert_eq!(sink.events(), events);
    }
}
