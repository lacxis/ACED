import { useState } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { Button, Card, Chip, EmptyState, ErrorState, ListRow, LoadingState, Stat, Tabs, useToast, type ChipStatus } from '@/ui/components';

/** The gallery exists in dev and in Netlify previews, never in a production build (or a plain local build). */
export function galleryEnabled(env: { dev: boolean; context: string }): boolean {
  return env.dev || (env.context !== '' && env.context !== 'production');
}

const STATUSES: { status: ChipStatus; label: string }[] = [
  { status: 'in', label: 'In' }, { status: 'late', label: 'Late' }, { status: 'out', label: 'Not in' },
  { status: 'home', label: 'Home' }, { status: 'client', label: 'Client site' }, { status: 'leave', label: 'On leave' },
];

/*
 * Theme display: one theme at a time, switched with a toggle that uses the app's ThemeContext
 * (tokens are keyed to :root[data-theme], so two themes cannot be shown at once without extra scoping).
 */
export function GalleryPage() {
  const { theme, toggle } = useTheme();
  const toast = useToast();
  const [tab, setTab] = useState('a');
  return (
    <div className="ui-new" style={{ minHeight: '100dvh', padding: 'var(--s4)', background: 'var(--bg)', color: 'var(--ink)' }}>
      <h1 style={{ fontFamily: 'var(--fd)' }}>UI gallery · {theme === 'dark' ? 'Aurora' : 'Linen'}</h1>
      <Button variant="ghost" onClick={toggle}>Switch to {theme === 'dark' ? 'Linen' : 'Aurora'}</Button>
      <Card><Stat label="Present today" value={42} hint="of 58 staff" /></Card>
      <Card tone="raised">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {STATUSES.map((s) => <Chip key={s.status} {...s} />)}
        </div>
      </Card>
      <Card>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button>Primary</Button><Button variant="ghost">Ghost</Button><Button variant="danger">Danger</Button>
          <Button size="lg">Large</Button><Button busy>Busy</Button><Button disabled>Disabled</Button>
        </div>
      </Card>
      <Card>
        <ListRow title="Static row" meta="Meta text" trailing={<Chip status="in" label="In" />} />
        <ListRow title="Clickable row" meta="Opens something" onClick={() => toast.show('Row clicked')} />
      </Card>
      <Card>
        <Tabs tabs={[{ id: 'a', label: 'Week' }, { id: 'b', label: 'Month' }, { id: 'c', label: 'Year' }]} value={tab} onChange={setTab} />
      </Card>
      <Card><LoadingState label="Loading" /></Card>
      <Card><EmptyState title="Nothing here" hint="Come back later" /></Card>
      <Card><ErrorState message="Could not load" onRetry={() => toast.show('Retrying')} /></Card>
      <Button onClick={() => toast.show('Saved')}>Show toast</Button>{' '}
      <Button variant="danger" onClick={() => toast.show('Something failed', 'error')}>Show error toast</Button>
    </div>
  );
}
