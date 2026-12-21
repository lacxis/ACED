import { describe, expect, it } from 'vitest';
import type { AttendanceRecord } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';
import { todayView, type TodayInput } from './view';

const rec = (p: Partial<AttendanceRecord>): AttendanceRecord => ({ clockIn: '07:52', clockOut: null, workLocation: 'office', source: 'self', ...p });
const view = (p: Partial<TodayInput>) => todayView({
  nowMin: 472, settings: DEFAULT_SETTINGS, rec: null, onLeave: false, working: true, place: 'office', queued: {}, online: true,
  manager: 'Bola', usual: null, weekdayName: 'Monday', graceLeft: 2, tomorrow: 'Tomorrow is an office day.', ...p,
});

describe('todayView before clocking in', () => {
  it('counts down to the late line, with the usual time when known', () => {
    expect(view({ usual: 476 })).toMatchObject({ action: 'in', value: '7:52', title: '28 min to the late line', text: 'You usually get in at 7:56 on Mondays.' });
  });
  it('8:20 itself is still on time; 8:21 is late and says whether a grace day covers it', () => {
    expect(view({ nowMin: 500 }).title).toBe('Clock in this minute to be on time');
    expect(view({ nowMin: 501 }).text).toMatch(/grace day covers it/);
    expect(view({ nowMin: 501, graceLeft: 0 }).text).toMatch(/marked late/);
  });
  it('no signal: can still clock in; a home day waits for signal', () => {
    expect(view({ online: false })).toMatchObject({ action: 'in', title: 'You can still clock in' });
    expect(view({ online: false, place: 'home' }).action).toBeNull();
    expect(view({ place: 'home' }).action).toBe('wfh');
  });
  it('leave, holidays and rest days ask for nothing', () => {
    expect(view({ onLeave: true })).toMatchObject({ action: null, kicker: 'On leave' });
    expect(view({ holiday: 'Christmas Day', working: false })).toMatchObject({ action: null, title: 'Christmas Day' });
    expect(view({ working: false })).toMatchObject({ action: null, kicker: 'Rest day' });
  });
});

describe('todayView with a saved clock', () => {
  it('says the time is kept, and draws it as saved', () => {
    const v = view({ online: false, queued: { in: 472 }, nowMin: 480 });
    expect(v).toMatchObject({ value: '7:52', action: null, tone: 'warn', title: 'Your 7:52 clock-in isn’t sent yet', fill: { from: 472, to: 480, saved: true } });
    expect(v.canSend).toBe(false);
  });
  it('back online: sending, with a way to push it', () => {
    expect(view({ queued: { in: 472 } })).toMatchObject({ title: 'Sending your 7:52 clock-in', canSend: true });
  });
  it('offline all day: can still save a clock-out after closing time', () => {
    expect(view({ online: false, queued: { in: 472 }, nowMin: 1024 }).action).toBe('out');
    expect(view({ online: false, queued: { in: 472, out: 1024 }, nowMin: 1030 })).toMatchObject({ value: '5:04', action: null });
  });
});

describe('todayView at work', () => {
  it('before closing time, holding asks to leave early', () => {
    expect(view({ rec: rec({}), nowMin: 720 })).toMatchObject({ action: 'early', value: '4h 08m', title: 'In at 7:52, on time' });
    expect(view({ rec: rec({}), nowMin: 720, early: 'pending' })).toMatchObject({ action: null, title: 'Waiting for Bola' });
    expect(view({ rec: rec({}), nowMin: 720, early: 'approved' }).action).toBe('out');
    expect(view({ rec: rec({}), nowMin: 720, early: 'rejected' })).toMatchObject({ action: 'early', title: 'Your early leave was declined' });
  });
  it('from closing time, holding clocks out, with or without signal', () => {
    expect(view({ rec: rec({}), nowMin: 1020 }).action).toBe('out');
    expect(view({ rec: rec({}), nowMin: 1020, online: false })).toMatchObject({ action: 'out', title: 'You can still clock out' });
  });
  it('late, and a time HR has to check', () => {
    expect(view({ rec: rec({ clockIn: '08:30' }), nowMin: 600 }).title).toBe('In at 8:30, 10 min late');
    expect(view({ rec: rec({ review: { reason: 'offline_unverified', at: 1 } }), nowMin: 600 }).title).toBe('You’re in. HR will check the time');
  });
  it('done, home and client days', () => {
    expect(view({ rec: rec({ clockOut: '17:04' }), nowMin: 1100 })).toMatchObject({ action: null, value: '9h 12m', hint: '7:52 to 5:04' });
    expect(view({ rec: rec({ clockIn: null, declared: true, workLocation: 'client_site', clientRef: { clientId: 'Dangote' } }) }).text).toMatch(/Dangote/);
  });
  it('someone who worked on a leave day still sees their day', () => {
    expect(view({ rec: rec({}), nowMin: 1020, onLeave: true }).action).toBe('out');
  });
});
