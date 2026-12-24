import { useCallback, useState } from 'react';
import { Button, Calendar, Card, Chip, CommandBar, EmptyState, ErrorState, HoldButton, ListRow, LoadingState, Ring, Sheet, Stat, SwipeCard, Tabs, useCommandShortcut, useToast, type ChipStatus } from '@/ui/components';
import './GalleryPage.css';

const STATUSES: { status: ChipStatus; label: string }[] = [
  { status: 'in', label: 'In' }, { status: 'late', label: 'Late' }, { status: 'out', label: 'Not in' },
  { status: 'home', label: 'Home' }, { status: 'client', label: 'Client site' }, { status: 'leave', label: 'On leave' },
];

const noop = () => {};

function Pane({ theme, name }: { theme: 'dark' | 'light'; name: string }) {
  const toast = useToast();
  const [tab, setTab] = useState('a');
  const [sheet, setSheet] = useState(false);
  const [cmd, setCmd] = useState(false);
  const openCmd = useCallback(() => setCmd(true), []);
  useCommandShortcut(name === 'Aurora' ? openCmd : noop);
  const commands = [
    { id: 'leave', label: 'Leave planner', hint: 'G L', run: () => toast.show('Leave planner') },
    { id: 'settle', label: 'Settle month', run: () => toast.show('Settle month') },
    { id: 'team', label: 'Team today', hint: 'G T', run: () => toast.show('Team today') },
  ];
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
      <Card><Ring value={0.62} label="4h 10m" sublabel="of 8h today" /></Card>
      <Card><HoldButton label="Hold to clock in" onComplete={() => toast.show('Clocked in')} /></Card>
      <SwipeCard title="Leave request" meta="Ada O. · 3 days" onApprove={() => toast.show('Approved')} onDecline={() => toast.show('Declined')} />
      <Card><Calendar month="2026-12" marks={{ '2026-12-25': 'holiday', '2026-12-28': 'holiday', '2026-12-09': 'leave', '2026-12-14': 'away', '2026-12-17': 'pending' }} onSelect={(d) => toast.show(d)} /></Card>
      <div className="gallery__row">
        <Button variant="ghost" onClick={() => setSheet(true)}>Open sheet</Button>
        <Button variant="ghost" onClick={openCmd}>Open command bar{name === 'Aurora' ? ' (Ctrl+K)' : ''}</Button>
      </div>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Sheet"><p>Focus stays inside until it closes.</p><Button onClick={() => setSheet(false)}>Done</Button></Sheet>
      <CommandBar open={cmd} onClose={() => setCmd(false)} items={commands} />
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
