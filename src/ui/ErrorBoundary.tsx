import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from './components/States';
import './ErrorBoundary.css';

interface State { failed: boolean }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="ui-new ui-boundary">
        <ErrorState
          message="Something went wrong on this screen."
          actionLabel="Reload"
          onRetry={() => window.location.reload()}
        />
      </div>
    );
  }
}
