import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Announcement, Employee } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { fmtDay, fmtRange } from '@/domain/dates';
import { leaveLabel } from '@/domain/leave';
import { canConfigure, isHR } from '@/domain/permissions';
import { useApprovals } from '@/features/team/useApprovals';
import { reasonFor } from '@/services/api';
import { callDay, useNotices } from '@/services/day';
import { useMyCorrections, useMyLeaves, useStaff } from '@/services/hooks';
import { Button, Card, LoadingState, useToast } from '@/ui/components';
import { PushCard } from './PushCard';
import './NotificationsPage.css';

export function NotificationsPage() {
  const { user } = useAuth();
  return user ? <Notifications me={user} /> : null;
}

function Notifications({ me }: { me: Employee }) {
  const { staff } = useStaff();
  const { items } = useApprovals(me, staff);
  const { leaves } = useMyLeaves(me.uid);
  const { corrections } = useMyCorrections(me.uid);
  const decided = (s: string) => s === 'approved' || s === 'rejected';
  const answers = [
    ...leaves.filter((l) => decided(l.status)).map((l) => ({ id: l.id, when: l.createdAt, yes: l.status === 'approved', what: `${leaveLabel(l.type)}, ${fmtRange(l.startDate, l.endDate)}` })),
    ...corrections.filter((c) => decided(c.status)).map((c) => ({ id: c.id, when: c.createdAt, yes: c.status === 'approved', what: `Time fix, ${fmtDay(c.date)}` })),
  ].sort((a, b) => (a.when < b.when ? 1 : -1)).slice(0, 6);

  return (
    <div className="note ui-new">
      <header className="note__top"><h1>Notifications</h1></header>
      {items.length > 0 && <Link to="/attendance?view=approvals" className="note__wait"><b>{items.length === 1 ? '1 request is' : `${items.length} requests are`} waiting for you</b><span>Review</span></Link>}
      <div className="note__grid">
        <NoticeBoard posts={isHR(me.roles) || canConfigure(me.roles)} />
        <div className="note__side">
          <PushCard />
          {answers.length > 0 && (
            <Card as="section">
              <h2>Answers to your requests</h2>
              <ul className="note__list">{answers.map((a) => <li key={a.id}><span>{a.what}</span><b className={a.yes ? 'is-yes' : 'is-no'}>{a.yes ? 'Approved' : 'Declined'}</b></li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function NoticeBoard({ posts }: { posts: boolean }) {
  const notices = useNotices();
  const [params, setParams] = useSearchParams();
  const writing = posts && params.get('post') === '1';
  const write = (on: boolean) => setParams(on ? { post: '1' } : {}, { replace: true });
  return (
    <Card as="section">
      <div className="note__head"><h2>Company notices</h2>{posts && !writing && <Button onClick={() => write(true)}>Post a notice</Button>}</div>
      {writing && <PostForm onDone={() => write(false)} />}
      {notices === undefined ? <LoadingState label="Loading notices…" /> : !notices.length ? <p className="note__muted">Nothing posted yet.</p> : (
        <ul className="note__board">{notices.map((n) => <Notice key={n.id} n={n} posts={posts} />)}</ul>
      )}
    </Card>
  );
}

function PostForm({ onDone }: { onDone: () => void }) {
  const { show } = useToast();
  const [title, setTitle] = useState(''); const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const post = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) { setError('Add a title and a message.'); return; }
    setBusy(true); setError('');
    try { await callDay({ action: 'notice.post', title: title.trim(), body: body.trim() }); show('Posted. Everyone has been told.'); onDone(); }
    catch (x) { setError(reasonFor(x, 'It didn’t post. Try again.')); } finally { setBusy(false); }
  };
  return (
    <form className="note__form" noValidate onSubmit={(e) => void post(e)}>
      <label>Title<input value={title} maxLength={80} autoFocus onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Message<textarea rows={4} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} /></label>
      <p className="note__muted">Everyone gets an alert if they have notifications on, and sees this on their first screen for a week.</p>
      {error && <p className="note__err" role="alert">{error}</p>}
      <div className="note__acts"><Button type="submit" busy={busy}>Post to everyone</Button><Button variant="ghost" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function Notice({ n, posts }: { n: Announcement; posts: boolean }) {
  const { show } = useToast();
  const [asking, setAsking] = useState(false); const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try { await callDay({ action: 'notice.remove', id: n.id }); show('Notice removed.'); } catch (e) { show(reasonFor(e, 'It wasn’t removed. Try again.'), 'error'); setBusy(false); }
  };
  return (
    <li>
      <h3>{n.title}</h3>
      <p>{n.body}</p>
      <small>{n.by}, {fmtDay(n.createdAt)}</small>
      {posts && (asking
        ? <div className="note__acts"><Button variant="danger" busy={busy} onClick={() => void remove()}>Remove for everyone</Button><Button variant="ghost" onClick={() => setAsking(false)}>Keep it</Button></div>
        : <button type="button" className="note__link" onClick={() => setAsking(true)}>Remove<span className="note__sr"> {n.title}</span></button>)}
    </li>
  );
}
