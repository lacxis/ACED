import type { AttendanceRecord, AttendanceSettings, EarlyOut } from '@/types';
import { hmToMinutes } from '@/domain/time';

/** What the ring's centre does when held. 'early' opens the early-leave sheet. */
export type HoldAction = 'in' | 'out' | 'wfh' | 'early';
export type Tone = 'plain' | 'good' | 'warn' | 'bad';

export interface TodayInput {
  nowMin: number;
  settings: AttendanceSettings;
  rec: AttendanceRecord | null;
  onLeave: boolean;
  holiday?: string;
  working: boolean;
  /** Where the person says they are today (the schedule's answer unless they changed it). */
  place: 'office' | 'home';
  /** Clocks saved on this phone, as minutes of the day. */
  queued: { in?: number; out?: number };
  online: boolean;
  early?: EarlyOut['status'];
  /** Why early leave was declined. */
  earlyNote?: string;
  manager: string;
  usual: number | null;
  weekdayName: string;
  graceLeft: number;
  tomorrow: string;
}

export interface TodayView {
  kicker: string;
  value: string;
  action: HoldAction | null;
  /** The line under the big number: what holding does, or a plain fact. */
  hint: string;
  fill?: { from: number; to: number; saved: boolean };
  tone: Tone;
  title: string;
  text: string;
  /** Offer "Send now" (a saved clock and a connection). */
  canSend?: boolean;
}

/** Minutes of the day as "7:52" (12-hour, no am/pm). */
export const hm = (m: number) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(Math.floor(m) % 60).padStart(2, '0')}`;
export const hmAp = (m: number) => `${hm(m)} ${m < 720 ? 'am' : 'pm'}`;
const dur = (m: number) => { const n = Math.max(0, Math.floor(m)); return `${Math.floor(n / 60)}h ${String(n % 60).padStart(2, '0')}m`; };

/** Everything the Today ring and its message say, for one moment. Pure. */
export function todayView(i: TodayInput): TodayView {
  const { nowMin, rec, queued, online } = i;
  const late = hmToMinutes(i.settings.lateThreshold);
  const end = hmToMinutes(i.settings.workEnd);
  const now = hm(nowMin);
  const quiet = (kicker: string, title: string, text: string): TodayView =>
    ({ kicker, value: now, action: null, hint: '', tone: 'plain', title, text });

  if (rec?.declared) {
    return rec.workLocation === 'home'
      ? { ...quiet('Working from home', 'You’re marked present', 'No clock-out needed on a home day.'), tone: 'good' }
      : { ...quiet('Client site', 'You’re marked present', `At ${rec.clientRef?.clientId ?? 'a client'} today. No clock-out needed.`), tone: 'good' };
  }

  const inAt = rec?.clockIn ? hmToMinutes(rec.clockIn) : queued.in;
  if (rec?.clockOut && rec.clockIn) {
    const out = hmToMinutes(rec.clockOut);
    return {
      kicker: 'Done for today', value: dur(out - inAt!), action: null, hint: `${hm(inAt!)} to ${hm(out)}`,
      fill: { from: inAt!, to: out, saved: false }, tone: 'good', title: 'That’s your day recorded', text: i.tomorrow,
    };
  }

  const savedText = (day: string) => (online ? 'This takes a few seconds. Keep ACED open.' : day);
  if (queued.out !== undefined) {
    const t = hm(queued.out);
    return {
      kicker: online ? 'Signal is back' : 'Saved on this phone', value: t, action: null, hint: '',
      fill: { from: inAt ?? queued.out, to: queued.out, saved: true }, tone: online ? 'plain' : 'warn',
      title: online ? `Sending your ${t} clock-out` : `Your ${t} clock-out isn’t sent yet`,
      text: savedText('Open ACED once more tonight when you have signal. Tomorrow is too late.'), canSend: online,
    };
  }
  if (!rec?.clockIn && queued.in !== undefined) {
    const t = hm(queued.in);
    const canLeave = nowMin >= end; // offline all day: the clock-out is saved behind the clock-in
    return {
      kicker: online ? 'Signal is back' : 'Saved on this phone', value: t, action: canLeave ? 'out' : null, hint: canLeave ? 'Hold to clock out' : '',
      fill: { from: queued.in, to: Math.max(nowMin, queued.in), saved: true }, tone: online ? 'plain' : 'warn',
      title: online ? `Sending your ${t} clock-in` : `Your ${t} clock-in isn’t sent yet`,
      text: savedText(`Open ACED again when you have signal, before the day ends. Your time stays ${t}.`), canSend: online,
    };
  }

  if (rec?.clockIn && inAt !== undefined) {
    const over = nowMin >= end || i.early === 'approved';
    const wasLate = rec.clockIn > i.settings.lateThreshold;
    const base = { kicker: 'At work', value: dur(nowMin - inAt), fill: { from: inAt, to: Math.max(nowMin, inAt), saved: false } };
    const act = over ? { action: 'out' as const, hint: 'Hold to clock out' }
      : i.early === 'pending' ? { action: null, hint: 'Early leave requested' }
      : { action: 'early' as const, hint: 'Hold to leave early' };
    if (over && !online) return { ...base, ...act, tone: 'plain', title: 'You can still clock out', text: 'With no signal, the time is saved on this phone first.' };
    if (i.early === 'approved' && nowMin < end) return { ...base, ...act, tone: 'good', title: 'You’re cleared to leave early', text: `Approved by ${i.manager}. Clock out when you go.` };
    if (i.early === 'pending') return { ...base, ...act, tone: 'warn', title: `Waiting for ${i.manager}`, text: `You can clock out once it’s approved, or at ${hmAp(end)}.` };
    if (i.early === 'rejected' && nowMin < end) return { ...base, ...act, tone: 'warn', title: 'Your early leave was declined', text: `${i.earlyNote ? `“${i.earlyNote}” ` : ''}Clock-out opens at ${hmAp(end)}.` };
    if (rec.review) return { ...base, ...act, tone: 'warn', title: 'You’re in. HR will check the time', text: `Your phone’s saved time couldn’t be confirmed, so ${hm(inAt)} was recorded. You don’t need to do anything.` };
    if (wasLate) return { ...base, ...act, tone: 'plain', title: `In at ${hm(inAt)}, ${inAt - late} min late`, text: `Clock-out opens at ${hmAp(end)}.` };
    return { ...base, ...act, tone: 'good', title: `In at ${hm(inAt)}, on time`, text: over ? 'Hold the ring when you leave.' : `Clock-out opens at ${hmAp(end)}.` };
  }

  if (i.onLeave) return quiet('On leave', 'You’re on leave today', 'Nothing to record. Enjoy your time off.');
  if (i.holiday) return quiet('Public holiday', i.holiday, 'Nothing to record today.');
  if (!i.working) return quiet('Rest day', 'No work today', 'Nothing to record. Enjoy your day off.');

  if (i.place === 'home') {
    return online
      ? { kicker: 'Home day', value: now, action: 'wfh', hint: 'Hold to confirm', tone: 'plain', title: 'Working from home today?', text: 'One confirmation marks you present for the day.' }
      : { kicker: 'Home day', value: now, action: null, hint: '', tone: 'warn', title: 'Connect to confirm your home day', text: 'You can confirm any time today, once you have signal.' };
  }
  const base = { kicker: 'Office day', value: now, action: 'in' as const, hint: 'Hold to clock in', tone: 'plain' as Tone };
  if (!online) return { ...base, title: 'You can still clock in', text: 'With no signal, the time is saved on this phone first.' };
  if (nowMin > late) {
    return {
      ...base, tone: 'warn', title: `It’s past ${hm(late)}`,
      text: i.graceLeft > 0 ? 'Clocking in now is late, but a grace day covers it and your run continues.' : 'If you clock in now, you’ll be marked late.',
    };
  }
  const min = Math.floor(late - nowMin);
  return {
    ...base, title: min === 0 ? 'Clock in this minute to be on time' : `${min >= 60 ? dur(min) : `${min} min`} to the late line`,
    text: i.usual !== null ? `You usually get in at ${hm(i.usual)} on ${i.weekdayName}s.` : `You’re on time until ${hmAp(late)}.`,
  };
}
