import { rulesOn } from '@/domain/schedule';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { CorrectionRequest, Employee } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useToday } from '@/data/useToday';
import { addDays, addMonths, fmtDay } from '@/domain/dates';
import { leaveTypesFor } from '@/domain/leave';
import { monthDays, monthFacts, type DayKind, type MonthDay } from '@/domain/month';
import { balanceIn, breakFor, isLive, smartPicks } from '@/domain/planner';
import { approvedLeaveDates } from '@/domain/reports';
import { onTimeRun } from '@/domain/run';
import { hmToMinutes } from '@/domain/time';
import { hmAp } from '@/features/today/view';
import { reasonFor } from '@/services/api';
import { useHistory, useLeaveEntitlements, useLeaveTypes, useMyCorrections, useMyLeaves, useRecord, useSettings } from '@/services/hooks';
import * as api from '@/services/db';
import { Button, Card, Chip, ListRow, LoadingState, useToast, type ChipStatus } from '@/ui/components';
import { Story } from './Story';
import { FixSheet, type FixDraft } from './FixSheet';
import './MonthPage.css';

const CHIP: Record<DayKind, { status: ChipStatus; label: string }> = {
  on: { status: 'in', label: 'On time' }, late: { status: 'late', label: 'Late' }, open: { status: 'late', label: 'No clock-out' },
  home: { status: 'home', label: 'Home' }, client: { status: 'client', label: 'Client' }, leave: { status: 'leave', label: 'On leave' },
  holiday: { status: 'leave', label: 'Holiday' }, missed: { status: 'out', label: 'No record' }, unconfirmed: { status: 'out', label: 'Not confirmed' },
  today: { status: 'in', label: 'Today' },
};
const at = (hm?: string | null) => (hm ? hmAp(hmToMinutes(hm)) : '');
const PLACE = { office: 'Office', home: 'Home', client_site: 'Client site' };

export function MonthPage() {
  const { user } = useAuth();
  return user ? <Month me={user} /> : null;
}

function Month({ me }: { me: Employee }) {
  const today = useToday();
  const settings = useSettings();
  const { rec } = useRecord(me.uid, today);
  const { history, loading } = useHistory(me.uid);
  const { leaves } = useMyLeaves(me.uid);
  const { corrections } = useMyCorrections(me.uid);
  const types = useLeaveTypes();
  const entitlements = useLeaveEntitlements(me.uid);
  const [params, setParams] = useSearchParams();
  const asked = params.get('fix');
  const [month, setMonth] = useState((asked ?? today).slice(0, 7));
  const [fix, setFix] = useState<FixDraft | null>(asked && asked <= today
    ? { date: asked, clockIn: params.get('in') ?? '', clockOut: params.get('out') ?? '', reason: 'No signal: my clock could not be sent that day', missed: true, hasRecord: !params.get('in') } : null);

  const records = useMemo(() => [...history.filter((h) => h.date !== today), ...(rec ? [{ date: today, rec }] : [])], [history, rec, today]);
  const leaveDays = useMemo(() => approvedLeaveDates(leaves, addDays(today, -400), today, settings), [leaves, settings, today]);
  const days = useMemo(() => monthDays(month, records, leaveDays, settings, today), [month, records, leaveDays, settings, today]);
  const facts = useMemo(() => monthFacts(days, settings), [days, settings]);
  const run = useMemo(() => onTimeRun(records, leaveDays, settings, today), [records, leaveDays, settings, today]);
  const first = records.reduce((m, r) => (r.date < m ? r.date : m), today).slice(0, 7);
  const isNow = month === today.slice(0, 7);
  const pending = new Set(corrections.filter((c) => c.status === 'pending').map((c) => c.date));

  const annual = leaveTypesFor(types, me.gender)[0];
  const total = annual ? entitlements[annual.id] ?? annual.days : 0;
  const bal = balanceIn(today.slice(0, 4), total, leaves, annual?.name ?? '', settings);
  const tip = useMemo(() => {
    const taken = new Set(leaves.filter(isLive).flatMap((l) => breakFor(l.startDate, l.endDate, settings)?.days ?? []));
    return smartPicks(today, settings, taken, (d) => d.length <= bal.left - bal.waiting).find((p) => p.end.slice(0, 4) === today.slice(0, 4)); // the allowance shown is this year's
  }, [leaves, settings, today, bal.left, bal.waiting]);

  const openFix = (d: MonthDay) => setFix({ date: d.date, clockIn: d.rec?.clockIn ?? '', clockOut: d.rec?.clockOut ?? '', reason: '', missed: false, hasRecord: !!d.rec });
  const closeFix = () => { setFix(null); if (asked) setParams({}, { replace: true }); };

  return (
    <div className="month ui-new">
      <header className="month__top">
        <div><h1>My month</h1><p>This summary is only for you. Your line manager and HR can see your times.</p></div>
        <div className="month__nav">
          <Button variant="ghost" disabled={month <= first} onClick={() => setMonth(addMonths(month, -1))}><span aria-hidden="true">‹</span><span className="month__sr">Earlier month</span></Button>
          <b aria-live="polite">{fmtDay(`${month}-15`, { month: 'long', year: 'numeric' })}</b>
          <Button variant="ghost" disabled={isNow} onClick={() => setMonth(addMonths(month, 1))}><span aria-hidden="true">›</span><span className="month__sr">Later month</span></Button>
        </div>
      </header>
      {loading ? <LoadingState label="Loading your month…" /> : (
        <div className="month__grid">
          <Story key={month} month={month} isNow={isNow} facts={facts} run={run} left={bal.left} tip={tip} days={days} />
          <div className="month__side">
            <Card as="section">
              <h2>Day by day</h2>
              <p className="month__muted">Something wrong with a day? Tap it to ask HR for a fix.</p>
              {!days.length && <p className="month__muted">Nothing here for this month.</p>}
              <ul className="month__list">
                {days.map((d) => (
                  <li key={d.date}>
                    <ListRow
                      title={fmtDay(d.date)}
                      meta={pending.has(d.date) ? 'Time fix asked for, with HR'
                        : d.kind === 'holiday' ? d.holiday
                        : d.rec?.clockIn ? `${at(d.rec.clockIn)} to ${d.rec.clockOut ? at(d.rec.clockOut) : d.date === today ? 'now' : 'no clock-out'}. ${PLACE[d.rec.workLocation]}` : undefined}
                      trailing={<Chip {...(d.kind === 'today' && d.rec?.clockIn && d.rec.clockIn > rulesOn(d.date, settings).lateThreshold ? CHIP.late : CHIP[d.kind])} />}
                      onClick={d.kind === 'holiday' || d.kind === 'leave' || d.kind === 'today' || pending.has(d.date) ? undefined : () => openFix(d)}
                    />
                  </li>
                ))}
              </ul>
            </Card>
            <Fixes list={corrections} uid={me.uid} />
          </div>
        </div>
      )}
      <FixSheet draft={fix} uid={me.uid} today={today} onClose={closeFix} />
    </div>
  );
}

const STATE = { pending: 'With HR', approved: 'Fixed', rejected: 'Declined', cancelled: 'Cancelled', manager_approved: 'With HR' };
function Fixes({ list, uid }: { list: CorrectionRequest[]; uid: string }) {
  const { show: toast } = useToast();
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || (a.date < b.date ? 1 : -1));
  const cancel = (c: CorrectionRequest) => api.cancelCorrection(uid, c.id).then(() => toast('Request cancelled.')).catch((e) => toast(reasonFor(e, 'Could not cancel it. Try again.'), 'error'));
  return (
    <Card as="section">
      <h2>Time fixes you asked for</h2>
      <ul className="month__fixes">
        {(all ? sorted : sorted.slice(0, 3)).map((c) => (
          <li key={c.id}>
            <div><b>{fmtDay(c.date)}</b><span>{[c.clockIn && `in ${at(c.clockIn)}`, c.clockOut && `out ${at(c.clockOut)}`].filter(Boolean).join(', ')}{c.status === 'rejected' && c.note ? `. “${c.note}”` : ''}</span></div>
            <span className={`month__st is-${c.status}`}>{STATE[c.status]}{c.status === 'rejected' && c.decidedBy ? ` by ${c.decidedBy.split(' ')[0]}` : ''}</span>
            {c.status === 'pending' && <button type="button" className="month__link" onClick={() => void cancel(c)}>Cancel<span className="month__sr"> the fix for {fmtDay(c.date)}</span></button>}
          </li>
        ))}
      </ul>
      {list.length > 3 && <Button variant="ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</Button>}
    </Card>
  );
}
