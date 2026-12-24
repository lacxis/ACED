import type { AttendanceRecord, AttendanceSettings, LeaveRequest, WatchlistSettings } from '@/types';
import { addDays } from './dates';
import { mondayOf } from './register';
import { isWorkingDay, rulesOn } from './schedule';
import { hmToMinutes, weekday } from './time';

/** HR's watchlist thresholds when settings don't say otherwise. */
export const WATCH_DEFAULTS: Required<WatchlistSettings> = { lateSyncMin: 30, sameDeviceMin: 10, lateWeekdays: 4, longDayHours: 10, longDays: 4 };
export const watchSettings = (w?: WatchlistSettings): Required<WatchlistSettings> => ({ ...WATCH_DEFAULTS, ...(w ?? {}) });

export type FlagKind = 'out' | 'offline' | 'device' | 'late' | 'long';
/** One rule that fired, for one person (or two, for a shared phone). `key` changes when the facts do, so a dismissed flag comes back if it happens again. */
export interface Flag { key: string; kind: FlagKind; uid: string; title: string; detail: string; date: string; rec?: AttendanceRecord }

export interface WatchInput {
  people: { uid: string; name: string }[];
  /** uid → date → record, including today. */
  recs: Record<string, Record<string, AttendanceRecord> | undefined>;
  leaves: LeaveRequest[];
  settings: AttendanceSettings;
  today: string;
  nowMin: number;
  dismissed?: Record<string, unknown> | null;
  /** How times and days are written on screen. */
  fmt: { time: (min: number) => string; day: (date: string) => string };
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const nothing = (r?: AttendanceRecord) => !r || (!r.clockIn && !r.declared);
const inMin = (r?: AttendanceRecord) => (r?.clockIn && !r.declared ? hmToMinutes(r.clockIn) : null);

/** The fixed rules from the design (6.3). Each flag says why it was raised. Nothing is guessed. */
export function watchlist(x: WatchInput): Flag[] {
  const w = watchSettings(x.settings.watchlist);
  const onLeave = (uid: string, d: string) => x.leaves.some((l) => l.uid === uid && l.status === 'approved' && l.startDate <= d && l.endDate >= d);
  const missed = (uid: string, d: string) => isWorkingDay(d, x.settings) && nothing(x.recs[uid]?.[d]) && !onLeave(uid, d);
  const late = (d: string, r?: AttendanceRecord) => { const m = inMin(r); return m !== null && m > hmToMinutes(rulesOn(d, x.settings).lateThreshold); };
  const out: Flag[] = [];
  const two = addDays(x.today, -13);

  for (const p of x.people) {
    const recs = x.recs[p.uid] ?? {};
    // Not in with no leave, once the late line has passed.
    const lateLine = hmToMinutes(rulesOn(x.today, x.settings).lateThreshold);
    if (x.nowMin > lateLine && missed(p.uid, x.today)) {
      let before = 0;
      for (let d = `${x.today.slice(0, 8)}01`; d < x.today; d = addDays(d, 1)) if (missed(p.uid, d)) before++;
      out.push({ key: `out-${p.uid}-${x.today}`, kind: 'out', uid: p.uid, date: x.today, title: `${p.name} isn’t in and has no leave`,
        detail: before ? `${ord(before + 1)} working day this month with nothing recorded` : `Past the late line, ${x.fmt.time(lateLine)}` });
    }
    // A clock made with no signal that the server couldn't trust, or that reached it late.
    for (const [d, r] of Object.entries(recs)) {
      if (d >= two && d <= x.today && r?.review) {
        out.push({ key: `off-${p.uid}-${d}`, kind: 'offline', uid: p.uid, date: d, rec: r,
          title: r.review.reason === 'offline_late' ? `${p.name}’s clock reached us late` : `${p.name}’s clock time couldn’t be confirmed`, detail: x.fmt.day(d) });
      }
    }
    // Late on the same weekday again and again.
    const byDay = new Map<number, string[]>();
    for (let d = addDays(x.today, -34); d <= x.today; d = addDays(d, 1)) if (late(d, recs[d])) byDay.set(weekday(d), [...(byDay.get(weekday(d)) ?? []), d]);
    for (const [wd, ds] of byDay) {
      if (ds.length < w.lateWeekdays) continue;
      const times = ds.map((d) => inMin(recs[d]) as number).sort((a, b) => a - b);
      out.push({ key: `late-${p.uid}-${wd}-${ds[ds.length - 1]}`, kind: 'late', uid: p.uid, date: ds[ds.length - 1],
        title: `${p.name}: late on ${ds.length} of the last 5 ${DAYS[wd - 1]}s`, detail: `Usually in at ${x.fmt.time(times[Math.floor((times.length - 1) / 2)])}` });
    }
    // Long days on site, this week or last.
    for (const mon of [mondayOf(x.today), addDays(mondayOf(x.today), -7)]) {
      let n = 0;
      for (let i = 0; i < 7; i++) {
        const r = recs[addDays(mon, i)];
        const a = inMin(r);
        if (a !== null && r?.clockOut && hmToMinutes(r.clockOut) - a > w.longDayHours * 60) n++;
      }
      if (n >= w.longDays) {
        out.push({ key: `long-${p.uid}-${mon}`, kind: 'long', uid: p.uid, date: mon,
          title: `${p.name}: long days ${mon === mondayOf(x.today) ? 'this week' : 'last week'}`, detail: `Over ${w.longDayHours} hours on site on ${n} days` });
        break;
      }
    }
  }

  // Two people clocking in from one phone, close together. The id is a random install id, not the hardware.
  const name = new Map(x.people.map((p) => [p.uid, p.name]));
  for (let d = two; d <= x.today; d = addDays(d, 1)) {
    const taps = x.people.flatMap((p) => { const r = x.recs[p.uid]?.[d]; const m = inMin(r); return m !== null && r?.deviceId ? [{ uid: p.uid, dev: r.deviceId, m }] : []; });
    for (let i = 0; i < taps.length; i++) {
      for (let j = i + 1; j < taps.length; j++) {
        const [a, b] = [taps[i], taps[j]].sort((s, t) => (s.uid < t.uid ? -1 : 1));
        const gap = Math.abs(a.m - b.m);
        if (a.dev !== b.dev || gap > w.sameDeviceMin) continue;
        out.push({ key: `dev-${d}-${a.uid}-${b.uid}`, kind: 'device', uid: a.uid, date: d, title: 'Two people, one phone',
          detail: `${name.get(a.uid)} and ${name.get(b.uid)} clocked in from the same phone on ${x.fmt.day(d)}, ${gap ? `${gap} min apart` : 'in the same minute'}` });
      }
    }
  }
  const order: FlagKind[] = ['out', 'offline', 'device', 'late', 'long'];
  return out.filter((f) => !x.dismissed?.[f.key]).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
