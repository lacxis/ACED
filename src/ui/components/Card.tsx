import type { ElementType, ReactNode } from 'react';
import './Card.css';

export function Card({ children, as: Tag = 'div', tone = 'default' }: { children: ReactNode; as?: ElementType; tone?: 'default' | 'raised' }) {
  return <Tag className={`ui-card ui-card--${tone}`}>{children}</Tag>;
}
