import type { ReactNode } from 'react';
import { Button } from './Button';
import './States.css';

export function LoadingState({ label }: { label: string }) {
  return (
    <div className="ui-state" role="status">
      <span className="ui-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="ui-state">
      <div className="ui-state__title">{title}</div>
      {hint && <div className="ui-state__hint">{hint}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry, actionLabel = 'Try again' }: { message: string; onRetry?: () => void; actionLabel?: string }) {
  return (
    <div className="ui-state ui-state--error" role="alert">
      <div className="ui-state__title">{message}</div>
      {onRetry && <Button variant="ghost" onClick={onRetry}>{actionLabel}</Button>}
    </div>
  );
}
