import type { ReactNode } from 'react';
import './Button.css';

export interface ButtonProps {
  children: ReactNode;
  variant?: 'primary' | 'ghost' | 'danger';
  size?: 'md' | 'lg';
  busy?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  type?: 'button' | 'submit' | 'reset';
}

export function Button({ children, variant = 'primary', size = 'md', busy = false, disabled = false, onClick, type = 'button' }: ButtonProps) {
  return (
    <button type={type} className={`ui-btn ui-btn--${variant} ui-btn--${size}`} disabled={disabled || busy} aria-busy={busy || undefined} onClick={onClick}>
      {children}
    </button>
  );
}
