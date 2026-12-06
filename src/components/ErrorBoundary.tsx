import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let display = error?.message || 'Unexpected workstation rendering error';
    try {
      const parsed = JSON.parse(display) as { error?: string; operationType?: string; path?: string };
      if (parsed?.error && parsed?.operationType) {
        display = `Cloud sync ${parsed.operationType} error on ${parsed.path ?? 'collection'}: ${parsed.error}`;
      }
    } catch {
      // Non-JSON error message
    }
    return { hasError: true, message: display };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] p-6">
          <div className="max-w-lg w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-6 space-y-4">
            <h1 className="font-display text-lg font-bold text-[var(--negative)]">
              Workstation Recovery Notice
            </h1>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              Restore Workstation View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
