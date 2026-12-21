import { useState } from 'react';
import { Button, Card, Chip, EmptyState, ErrorState, ListRow, LoadingState, Stat, Tabs, useToast, type ChipStatus } from '@/ui/components';
import './GalleryPage.css';

const STATUSES: { status: ChipStatus; label: string }[] = [
  { status: 'in', label: 'In' }, { status: 'late', label: 'Late' }, { status: 'out', label: 'Not in' },
  { status: 'home', label: 'Home' }, { status: 'client', label: 'Client site' }, { status: 'leave', label: 'On leave' },
];

function Pane({ theme, name }: { theme: 'dark' | 'light'; name: string }) {
  const toast = useToast();
  const [tab, setTab] = useState('a');
  return (
    // Container-scoped theme (tokens.css `.ui-new[data-theme]`), independent of the root theme.
    <section className="ui-new gallery__pane" data-theme={theme} aria-label={`${name} theme`}>
      <h2 className="gallery__title">{name}</h2>
      <Card><Stat label="Present today" value={42} hint="of 58 staff" /></Card>
      <Card tone="raised"><div className="gallery__row">{STATUSES.map((s) => <Chip key={s.status} {...s} />)}</div></Card>
      <Card>
        <div className="gallery__row">
          <Button>Primary</Button><Button variant="ghost">Ghost</Button><Button variant="danger">Danger</Button>
          <Button size="lg">Large</Button><Button busy>Busy</Button><Button disabled>Disabled</Button>
        </div>
      </Card>
      <Card>
        <ListRow title="Static row" meta="Meta text" trailing={<Chip status="in" label="In" />} />
        <ListRow title="Clickable row" meta="Opens something" onClick={() => toast.show('Row clicked')} />
      </Card>
      <Card><Tabs tabs={[{ id: 'a', label: 'Week' }, { id: 'b', label: 'Month' }, { id: 'c', label: 'Year' }]} value={tab} onChange={setTab} /></Card>
      <Card><LoadingState label="Loading" /></Card>
      <Card><EmptyState title="Nothing here" hint="Come back later" /></Card>
      <Card><ErrorState message="Could not load" onRetry={() => toast.show('Retrying')} /></Card>
      <div className="gallery__row">
        <Button onClick={() => toast.show('Saved')}>Show toast</Button>
        <Button variant="danger" onClick={() => toast.show('Something failed', 'error')}>Show error toast</Button>
      </div>
    </section>
  );
}

export default function GalleryPage() {
  return (
    <main className="ui-new gallery">
      <Pane theme="dark" name="Aurora" />
      <Pane theme="light" name="Linen" />
    </main>
  );
}
