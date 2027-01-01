import { addDays } from './dates';

/** All-day calendar entries as an iCalendar file (RFC 5545), which Outlook, Google and Apple calendars all read. */
export interface CalendarEntry {
  id: string; title: string;
  /** First and last day, both included. */
  start: string; end: string;
  /** `away` shows as out of office; `free` only informs, and never blocks the reader's own time. */
  show: 'away' | 'free';
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/[\r\n]+/g, ' ');
const day = (d: string) => d.replace(/-/g, '');
/** Lines over 75 bytes are folded; cut by character so an accented name is never split. */
function fold(line: string): string {
  const enc = new TextEncoder(); let out = ''; let n = 0;
  for (const ch of line) {
    const size = enc.encode(ch).length;
    if (n + size > 73) { out += '\r\n '; n = 1; }
    out += ch; n += size;
  }
  return out;
}

export function toIcs(name: string, entries: CalendarEntry[], now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ACED//Attendance//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
    ...entries.flatMap((e) => [
      'BEGIN:VEVENT', `UID:${esc(e.id)}@aced-attendance`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day(e.start)}`, `DTEND;VALUE=DATE:${day(addDays(e.end, 1))}`, // the end day is not included in the format
      `SUMMARY:${esc(e.title)}`, `TRANSP:${e.show === 'away' ? 'OPAQUE' : 'TRANSPARENT'}`,
      `X-MICROSOFT-CDO-BUSYSTATUS:${e.show === 'away' ? 'OOF' : 'FREE'}`, 'END:VEVENT',
    ]),
    'END:VCALENDAR', '',
  ].map((l) => fold(l)).join('\r\n');
}
