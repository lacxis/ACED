import { flushSync } from 'react-dom';
import { useMemo, useState, type CSSProperties } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import type { AttendanceSettings, CorrectionRequest, Employee, LeaveRequest } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useToday } from '@/data/useToday';
import { addMonths, fmtDay } from '@/domain/dates';
import { managesPeople, myReports, seesCompanyWide, seesPrivate } from '@/domain/permissions';
import { isLive } from '@/domain/planner';
import { DAY_WORDS, isWorked, type DayCell, type PersonRecords } from '@/domain/register';
import { dayRow, finishedDays, monthEnd, monthRow, onTimePct, reportPeople, type MonthRow } from '@/domain/report';
import { workingDates } from '@/domain/reports';
import { rulesOn } from '@/domain/schedule';
import { reasonFor } from '@/services/api';
import type { exportReport } from '@/services/db';
import { downloadReport } from './download';
import { useAllCorrections, useAllLeaves, useLeavesFor, useRangeRecords, useSettings, useStaff, useTodayFor } from '@/services/hooks';
import { Button, Card, LoadingState, useToast } from '@/ui/components';
import { leaveLabel } from '@/domain/leave';
import './ReportsPage.css';

const MONTHS = 24;
const monthName = (m: string, year = true) => fmtDay(`${m}-15`, { month: 'long', ...(year ? { year: 'numeric' } : {}) });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isMonth = (m: string | null): m is string => !!m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

export function ReportsPage() {
  const { user } = useAuth();
  const { staff, loading } = useStaff();
  if (!user) return null;
  if (loading) return <LoadingState label="Loading reports…" />;
  if (!managesPeople(user, staff.map((s) => s.reportingManager))) return <Navigate to="/" replace />;
  return <Reports me={user} staff={staff} />;
}

function Reports({ me, staff }: { me: Employee; staff: Employee[] }) {
  const today = useToday();
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  const asked = params.get('month');
  const month = isMonth(asked) && asked <= today.slice(0, 7) ? asked : today.slice(0, 7);
  const team = params.get('team') ?? 'all';
  const wide = seesCompanyWide(me.roles);
  const set = (p: Record<string, string>) => setParams((cur) => { const n = new URLSearchParams(cur); for (const [k, v] of Object.entries(p)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });

  const before = addMonths(month, -1); const from = `${before}-01`; const to = monthEnd(month);
  const all = useMemo(() => {
    const seen = wide ? staff : myReports(me.uid, staff);
    const active = new Set(staff.filter((s) => !s.archived).map((s) => s.uid));
    return reportPeople(seen.filter((p) => !wide || team === 'all' || (team === 'none' ? !p.reportingManager || !active.has(p.reportingManager) : p.reportingManager === team)), from);
  }, [wide, staff, me.uid, team, from]);
  const uids = useMemo(() => all.map((p) => p.uid), [all]);
  const { data, loading, failed } = useRangeRecords(uids, from, to);
  const company = useAllLeaves(wide); const scoped = useLeavesFor(useMemo(() => (wide ? [] : uids), [wide, uids]));
  const leaves = wide ? company.leaves : scoped.leaves;
  const people = useMemo(() => reportPeople(all, `${month}-01`), [all, month]);

  const days = useMemo(() => workingDates(`${month}-01`, to, settings), [month, to, settings]);
  const open = days.filter((d) => d <= today);
  const askedDay = params.get('day') ?? '';
  const tab = params.get('view') === 'day' ? 'day' : 'month';
  const day = open.includes(askedDay) ? askedDay : open[open.length - 1];
  const goDay = (d: string) => set({ view: 'day', day: d });

  const tabs = (
    <div className="rep__seg" role="group" aria-label="Report">
      {([['month', 'Month'], ['day', 'Day']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => set({ view: k === 'day' ? 'day' : '' })}>{l}</button>)}
    </div>
  );
  const teams = wide && <TeamSelect staff={staff} value={team} onChange={(t) => set({ team: t === 'all' ? '' : t })} />;
  const months = (
    <select aria-label="Month" value={month} onChange={(e) => set({ month: e.target.value, day: '' })}>
      {Array.from({ length: MONTHS }, (_, i) => addMonths(today.slice(0, 7), -i)).concat(month < addMonths(today.slice(0, 7), 1 - MONTHS) ? [month] : []).map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
    </select>
  );
  const shared = { people, data, leaves, settings, today, tabs, teams, team: wide && team !== 'all' ? team : undefined };

  return (
    <div className="rep ui-new">
      {loading || (wide ? company.loading : scoped.loading) ? <><header className="rep__top"><div><h1>{wide ? 'Attendance' : 'Your team'}</h1></div>{months}{tabs}</header><LoadingState label="Adding up the days…" /></>
        : failed ? <><header className="rep__top"><div><h1>{wide ? 'Attendance' : 'Your team'}</h1></div>{months}{tabs}</header><p role="alert">We couldn’t load these days. Check your signal, then reload.</p></>
          : tab === 'day' ? <DayView {...shared} day={day} open={open} goDay={goDay} months={months} />
            : <MonthView {...shared} title={wide ? 'Attendance' : 'Your team'} me={me} month={month} before={before} days={days} all={all} goDay={goDay} months={months} staff={staff} />}
    </div>
  );
}

interface Shared { people: Employee[]; data: Record<string, PersonRecords>; leaves: LeaveRequest[]; settings: AttendanceSettings; today: string; tabs: React.ReactNode; teams: React.ReactNode; months: React.ReactNode; team?: string; goDay: (d: string) => void }

function TeamSelect({ staff, value, onChange }: { staff: Employee[]; value: string; onChange: (v: string) => void }) {
  const managers = staff.filter((m) => !m.archived && staff.some((p) => p.reportingManager === m.uid));
  return (
    <select aria-label="Team" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="all">All teams</option>{managers.map((m) => <option key={m.uid} value={m.uid}>{m.firstName} {m.lastName}’s team</option>)}<option value="none">No line manager</option>
    </select>
  );
}

function ExportButton({ label, input, disabled }: { label: string; input: Parameters<typeof exportReport>[0]; disabled: boolean }) {
  const { show } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const name = await downloadReport(input);
      show(`${name} is in your downloads.`);
    } catch (e) { show(reasonFor(e, 'The file couldn’t be made. Try again.'), 'error'); } finally { setBusy(false); }
  };
  return <Button variant="ghost" busy={busy} disabled={disabled} onClick={() => void run()}>{label}</Button>;
}

// ---------- month ----------
/** Shapes: a full bar is a day worked, a low bar late, an outline absent, a thin line leave, a half bar no clock-out. */
const SHAPE: Record<DayCell['code'], string> = { P: 'P', H: 'P', C: 'P', L: 'L', M: 'M', A: 'A', V: 'V', S: 'V', N: 'F', '-': 'F' };
const KEY: [string, string][] = [['P', 'On time'], ['L', 'Late'], ['V', 'On leave'], ['A', 'No record'], ['M', 'No clock-out']];
type Sort = 'name' | 'late' | 'absent';

function MonthView({ people, data, leaves, settings, today, tabs, teams, team, months, title, me, month, before, days, all, goDay, staff }: Shared & {
  title: string; me: Employee; month: string; before: string; days: string[]; all: Employee[]; staff: Employee[];
}) {
  const [sort, setSort] = useState<Sort>('name');
  const [open, setOpen] = useState('');
  const [read, setRead] = useState('');
  const done = finishedDays(month, today, settings);
  const rows = useMemo(() => people.map((p): [Employee, MonthRow] => [p, monthRow(p, days, data[p.uid], leaves, settings, today)]), [people, days, data, leaves, settings, today]);
  const was = useMemo(() => { const d = finishedDays(before, today, settings); return onTimePct(reportPeople(all, `${before}-01`).map((p) => monthRow(p, d, data[p.uid], leaves, settings, today))); }, [all, before, data, leaves, settings, today]);
  const sorted = sort === 'name' ? rows : [...rows].sort((a, b) => b[1].t[sort] - a[1].t[sort]);
  const sum = (f: (r: MonthRow) => number) => rows.reduce((n, [, r]) => n + f(r), 0);
  const pct = onTimePct(rows.map(([, r]) => r));
  const annual = sum((r) => r.t.leave); const sick = sum((r) => r.t.sick);
  const lines = [...new Set(done.map((d) => rulesOn(d, settings).lateThreshold))];
  const current = month === today.slice(0, 7);
  // The one-page summary exists only while the print dialog is open, so the screen never holds a second copy.
  const [printing, setPrinting] = useState(false);
  const printOne = () => {
    flushSync(() => setPrinting(true));
    const end = () => { setPrinting(false); window.removeEventListener('afterprint', end); };
    window.addEventListener('afterprint', end);
    window.print();
  };

  const where = { office: 0, home: 0, client_site: 0 };
  rows.forEach(([p, r]) => r.cells.forEach((c, i) => { if (days[i] < today && isWorked(c.code)) where[data[p.uid]?.recs[days[i]]?.workLocation ?? 'office'] += 1; }));
  const most = Math.max(1, where.office + where.home + where.client_site);
  const grid = { '--n': days.length } as CSSProperties;
  const monday = (d: string, i: number) => (i > 0 && fmtDay(d, { weekday: 'short' }) === 'Mon' ? ' is-mon' : '');

  return (
    <>
      <header className="rep__top">
        <div><h1>{title}</h1><p>{monthName(month, false)}, {plural(done.length, 'working day')}{current && done.length ? ` so far, to ${fmtDay(done[done.length - 1])}` : ''}, {plural(people.length, 'person', 'people')}</p></div>
        {months}{tabs}
      </header>
      <dl className="rep__nums">
        <div><dd>{pct === null ? '–' : `${pct}%`}</dd><dt>on time<small>{was === null ? 'of days worked' : `${monthName(before, false)}: ${was}%`}</small></dt></div>
        <div><dd>{sum((r) => r.t.late)}</dd><dt>late arrivals<small>{lines.length === 1 ? `after ${lines[0]}` : 'the late time changed this month'}</small></dt></div>
        <div><dd>{sum((r) => r.t.absent)}</dd><dt>days with no record<small>no leave, no clock-in</small></dt></div>
        <div><dd>{annual + sick}</dd><dt>leave days<small>{sick} sick, {annual} other</small></dt></div>
      </dl>
      <div className="rep__ctl">
        <h2>Every day, by person</h2>{teams}
        <select aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value as Sort)}><option value="name">By name</option><option value="late">Most late first</option><option value="absent">Most days with no record first</option></select>
        <ExportButton label="Export" input={{ kind: 'month', month, team }} disabled={!people.length || !done.length} />
        <Button variant="ghost" disabled={!people.length || !done.length} onClick={printOne}>One-page PDF</Button>
      </div>
      {printing && <OnePage title={title} month={month} done={done.length} current={current} rows={rows} pct={pct} was={was} before={before}
        late={sum((r) => r.t.late)} absent={sum((r) => r.t.absent)} annual={annual} sick={sick} where={where} />}
      {!people.length ? <p>Nobody here for this month.</p> : (
        <>
          <ul className="rep__key">{KEY.map(([c, t]) => <li key={c}><i className={`rep__c is-${c}`} />{t}</li>)}</ul>
          <p className="rep__read">{read || <small>Choose a person for details<span className="rep__wide">, or a date for that day’s register</span>.</small>}</p>
          <div className="rep__g rep__dh"><span /><div className="rep__days" style={grid}>
            {days.map((d, i) => <button key={d} type="button" className={monday(d, i)} disabled={d > today} aria-label={`Open ${fmtDay(d)}`} onClick={() => goDay(d)}>{fmtDay(d, { weekday: 'narrow' })}<br />{Number(d.slice(8))}</button>)}
          </div><small>Late</small><small>No record</small></div>
          <ul className="rep__rows" onPointerLeave={() => setRead('')}>
            {sorted.map(([p, r]) => (
              <li key={p.uid}>
                <button type="button" className="rep__g rep__row" aria-expanded={open === p.uid} onClick={() => setOpen(open === p.uid ? '' : p.uid)}>
                  <b>{p.firstName} {p.lastName}</b>
                  <span className="rep__days" style={grid} aria-hidden="true">{r.cells.map((c, i) => <i key={days[i]} className={`rep__c is-${days[i] < today ? SHAPE[c.code] : 'F'}${monday(days[i], i)}`} onPointerEnter={() => setRead(`${p.firstName} ${p.lastName}, ${fmtDay(days[i])}: ${words(c, days[i], today)}`)} />)}</span>
                  <span className={`rep__num${r.t.late ? '' : ' is-0'}`}>{r.t.late}<span> late</span></span><span className={`rep__num${r.t.absent ? '' : ' is-0'}`}>{r.t.absent}<span> no record</span></span>
                </button>
                {open === p.uid && <Detail p={p} r={r} days={days} data={data[p.uid]} leaves={leaves} today={today} boss={staff.find((s) => s.uid === p.reportingManager)} seesFixes={seesPrivate(me.roles)} goDay={goDay} />}
              </li>
            ))}
          </ul>
        </>
      )}
      {most > 1 && <Card as="section"><h2>Where people worked</h2>
        <ul className="rep__where">{([['Office', where.office], ['Home', where.home], ['Client site', where.client_site]] as const).map(([k, v]) => <li key={k}><span>{k}</span><i style={{ width: `${Math.max(0.5, (v / most) * 100)}%` }} /><span><b>{v}</b> {v === 1 ? 'day' : 'days'}</span></li>)}</ul>
      </Card>}
    </>
  );
}
function words(c: DayCell, d: string, today: string): string {
  if (d >= today) return d === today ? 'today, not counted yet' : 'still to come';
  if (c.code === '-') return 'not counted';
  if (c.code === 'M' && c.late) return 'late, no clock-out';
  return c.code === 'H' ? 'worked from home' : c.code === 'C' ? 'at a client site' : DAY_WORDS[c.code].toLowerCase();
}

function Detail({ p, r, days, data, leaves, today, boss, seesFixes, goDay }: { p: Employee; r: MonthRow; days: string[]; data?: PersonRecords; leaves: LeaveRequest[]; today: string; boss?: Employee; seesFixes: boolean; goDay: (d: string) => void }) {
  const { corrections } = useAllCorrections(seesFixes);
  const waiting = (d: string): string => {
    if (corrections.some((c: CorrectionRequest) => c.uid === p.uid && c.date === d && c.status === 'pending')) return 'Time fix waiting for HR';
    const l = leaves.find((x) => x.uid === p.uid && x.status !== 'approved' && isLive(x) && x.startDate <= d && x.endDate >= d);
    if (l) return `${leaveLabel(l.type)} waiting for approval`;
    return data?.recs[d]?.review ? 'Offline time to check' : '';
  };
  const list = days.map((d, i) => ({ d, c: r.cells[i], rec: data?.recs[d], wait: waiting(d) })).filter(({ d, c, wait }) => d < today && ('LMAVS'.includes(c.code) || wait));
  return (
    <div className="rep__det">
      {list.length ? <ul>{list.map(({ d, c, rec, wait }) => <li key={d}><button type="button" className="rep__link" onClick={() => goDay(d)}>{fmtDay(d)}</button><span>{sentence(c, d, p.uid, leaves)}{(c.late || c.code === 'M') && rec?.clockIn ? `, in at ${rec.clockIn}` : ''}{wait && <> <i className="rep__chip is-warn">{wait}</i></>}</span></li>)}</ul> : <p>{r.t.worked ? 'On time every day.' : 'Nothing to show for this month.'}</p>}
      <small>{r.t.worked} of {plural(r.days, 'day')} worked.{boss ? ` Reports to ${boss.firstName} ${boss.lastName}.` : ''}{p.archived ? ' No longer with the company.' : ''}</small>
    </div>
  );
}
function sentence(c: DayCell, d: string, uid: string, leaves: LeaveRequest[]): string {
  if (c.code === 'V' || c.code === 'S') return `${leaves.find((l) => l.uid === uid && l.status === 'approved' && l.startDate <= d && l.endDate >= d)?.type ?? ''} leave`.trim();
  return c.code === 'A' ? 'Absent, no reason given' : c.code === 'M' ? (c.late ? 'Late, no clock-out' : 'No clock-out') : DAY_WORDS[c.code];
}

// ---------- day ----------
const TONE: Partial<Record<DayCell['code'], string>> = { P: 'is-good', H: 'is-good', C: 'is-good', L: 'is-warn', M: 'is-warn', A: 'is-bad' };
type Show = 'all' | 'late' | 'out';

function DayView({ people, data, leaves, settings, today, tabs, teams, team, months, day, open, goDay }: Shared & { day?: string; open: string[] }) {
  const [only, setOnly] = useState<Show>('all');
  const uids = useMemo(() => people.map((p) => p.uid), [people]);
  const live = day === today;
  const { map, loading } = useTodayFor(live ? uids : NOBODY, today);
  if (!day) return <><header className="rep__top"><div><h1>Day register</h1></div>{months}{tabs}</header><p>No working days yet this month. Choose an earlier month.</p></>;
  // Today is listened to, so people appear as they clock in.
  const list = people.map((p) => ({ p, x: dayRow(p, day, live && map[p.uid] ? { first: data[p.uid]?.first, recs: { [day]: map[p.uid]! } } : data[p.uid], leaves, settings, today) })).filter(({ x }) => x.cell.code !== '-');
  const n = (s: string) => list.filter(({ x }) => s.includes(x.cell.code)).length;
  const rows = list.filter(({ x }) => (only === 'late' ? x.cell.late : only === 'out' ? 'NAVS'.includes(x.cell.code) : true));
  const i = open.indexOf(day);
  return (
    <>
      <header className="rep__top">
        <div><h1>{fmtDay(day)}{live ? ', live' : ''}</h1><p>{n('PLHCM')} in, {list.filter(({ x }) => x.cell.late).length} late, {n('VS')} on leave, {live ? `${n('N')} not in yet` : `${n('A')} absent`}</p></div>
        <div className="rep__nav">
          <Button variant="ghost" disabled={i < 1} onClick={() => goDay(open[i - 1])}><span aria-hidden="true">‹</span><span className="rep__sr">Day before</span></Button>
          <select aria-label="Day" value={day} onChange={(e) => goDay(e.target.value)}>{[...open].reverse().map((d) => <option key={d} value={d}>{fmtDay(d)}</option>)}</select>
          <Button variant="ghost" disabled={i >= open.length - 1} onClick={() => goDay(open[i + 1])}><span aria-hidden="true">›</span><span className="rep__sr">Day after</span></Button>
        </div>{tabs}
      </header>
      <div className="rep__ctl">
        <div className="rep__seg" role="group" aria-label="Show">{([['all', 'Everyone'], ['late', 'Late'], ['out', 'Not in yet']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(k)}>{l}</button>)}</div>
        <span className="rep__sp" />{months}{teams}<ExportButton label="Export this day" input={{ kind: 'day', date: day, team }} disabled={!people.length} />
      </div>
      {live && loading ? <LoadingState label="Loading today…" /> : (
        <table className="rep__reg">
          <thead><tr><th scope="col">Name</th><th scope="col">Place</th><th scope="col">In</th><th scope="col">Out</th><th scope="col">Status</th></tr></thead>
          <tbody>{rows.map(({ p, x }) => (
            <tr key={p.uid}><th scope="row">{p.firstName} {p.lastName}</th><td>{x.place || '–'}</td><td>{x.clockIn || '–'}</td><td>{x.clockOut || '–'}</td>
              <td><i className={`rep__chip ${x.review ? 'is-warn' : TONE[x.cell.code] ?? ''}`}>{x.review ? 'Offline time to check' : x.status}</i></td></tr>
          ))}</tbody>
        </table>
      )}
      {!rows.length && !(live && loading) && <p>{only === 'all' ? 'Nobody here for this day.' : 'Nobody. That’s good news.'}</p>}
      <p className="rep__muted">On home and client days people confirm once, so there’s no clock-out time.</p>
    </>
  );
}
const NOBODY: string[] = [];

/** The month on one printed page: numbers only, no names of days or reasons. Saved as a PDF from the print dialog. */
function OnePage({ title, month, done, current, rows, pct, was, before, late, absent, annual, sick, where }: {
  title: string; month: string; done: number; current: boolean; rows: [Employee, MonthRow][]; pct: number | null; was: number | null; before: string;
  late: number; absent: number; annual: number; sick: number; where: { office: number; home: number; client_site: number };
}) {
  return (
    <section className="print-only printable rep-one" aria-hidden="true">
      <header><b>ACED Consulting</b><h1>{title}, {monthName(month)}</h1><p>{plural(done, 'working day')}{current ? ' so far' : ''}, {plural(rows.length, 'person', 'people')}. Printed {fmtDay(new Date().toISOString().slice(0, 10), { day: 'numeric', month: 'long', year: 'numeric' })}.</p></header>
      <dl>
        <div><dd>{pct === null ? '–' : `${pct}%`}</dd><dt>on time{was === null ? '' : ` (${monthName(before, false)}: ${was}%)`}</dt></div>
        <div><dd>{late}</dd><dt>late arrivals</dt></div>
        <div><dd>{absent}</dd><dt>days with no record</dt></div>
        <div><dd>{annual + sick}</dd><dt>leave days ({sick} sick)</dt></div>
        <div><dd>{where.office}</dd><dt>office days</dt></div>
        <div><dd>{where.home}</dd><dt>home days</dt></div>
        <div><dd>{where.client_site}</dd><dt>client-site days</dt></div>
      </dl>
      <table>
        <thead><tr><th scope="col">Person</th><th scope="col">Worked</th><th scope="col">Late</th><th scope="col">No record</th><th scope="col">Leave</th><th scope="col">Sick</th></tr></thead>
        <tbody>{rows.map(([p, r]) => <tr key={p.uid}><th scope="row">{p.firstName} {p.lastName}</th><td>{r.t.worked}</td><td>{r.t.late}</td><td>{r.t.absent}</td><td>{r.t.leave}</td><td>{r.t.sick}</td></tr>)}</tbody>
      </table>
    </section>
  );
}
