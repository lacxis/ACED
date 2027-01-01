import { adminStore, getAdminApp } from '../../server/lib/store';
import { calendarFeed } from '../../server/calendar';

/** Read by Outlook and other calendars, which can't sign in: the key in the link decides. */
export default async (req: Request) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
  try {
    const ics = await calendarFeed(adminStore(getAdminApp().database()), new URL(req.url).searchParams.get('key'));
    if (!ics) return new Response('This calendar link is no longer in use.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    return new Response(req.method === 'HEAD' ? null : ics, { headers: {
      'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="aced-leave.ics"',
      'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
    } });
  } catch (e) {
    console.error('calendar error', e instanceof Error ? e.message : 'unknown');
    return new Response('Something went wrong. Try again later.', { status: 500 });
  }
};
