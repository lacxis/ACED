import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from './components/States';
import { OfflineChunkError } from '@/data/lazyRoute';
import { reloadApp } from '@/data/swUpdate';
import './ErrorBoundary.css';

interface State { error: unknown; failed: boolean }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, failed: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { error } = this.state;
    if (error instanceof OfflineChunkError) {
      return (
        <div className="ui-new ui-boundary">
          <ErrorState
            message="This screen needs a connection the first time. Try again when you're back online."
            actionLabel="Retry"
            onRetry={() => { error.reset(); this.setState({ error: null, failed: false }); }}
          />
        </div>
      );
    }
    return (
      <div className="ui-new ui-boundary">
        <ErrorState message="Something went wrong on this screen." actionLabel="Reload" onRetry={reloadApp} />
      </div>
    );
  }
}
