import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const authState = vi.hoisted(() => ({
  currentUser: null as null | { getIdToken: () => Promise<string> },
}));

vi.mock('../firebase/config', () => ({
  auth: authState,
}));

import { callServer, ServerError, messageFor } from './api';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  authState.currentUser = { getIdToken: async () => 'tok-123' };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('callServer', () => {
  it('sends bearer token and body', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, data: { id: 7 } }));

    const result = await callServer<{ id: number }>('clock', { action: 'in' });

    expect(result).toEqual({ id: 7 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/.netlify/functions/clock');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer tok-123');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ action: 'in' });
  });

  it('sends no Authorization header when anonymous', async () => {
    authState.currentUser = null;
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, data: 'done' }));

    const result = await callServer<string>('accept-invite', { code: 'x' }, { anonymous: true });

    expect(result).toBe('done');
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('throws unauthenticated without calling fetch when signed out', async () => {
    authState.currentUser = null;

    const err = (await callServer('leave', {}).catch((e: unknown) => e)) as ServerError;

    expect(err).toBeInstanceOf(ServerError);
    expect(err.code).toBe('unauthenticated');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps error body to ServerError code', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: false, error: 'outside_geofence' }, 400));

    const err = (await callServer('clock', {}).catch((e: unknown) => e)) as ServerError;

    expect(err).toBeInstanceOf(ServerError);
    expect(err.code).toBe('outside_geofence');
  });

  it('maps an unknown server failure to the generic server code', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));

    const err = (await callServer('clock', {}).catch((e: unknown) => e)) as ServerError;

    expect(err).toBeInstanceOf(ServerError);
    expect(err.code).toBe('server');
  });

  it('network failure becomes offline', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    const err = (await callServer('clock', {}).catch((e: unknown) => e)) as ServerError;

    expect(err).toBeInstanceOf(ServerError);
    expect(err.code).toBe('offline');
  });
});

describe('messageFor', () => {
  it('outside_geofence returns exact copy', () => {
    expect(messageFor('outside_geofence')).toBe(
      "You're outside the office zone, so you can't clock in at the office.",
    );
  });

  it('covers the other mapped codes with exact copy', () => {
    expect(messageFor('location_required')).toBe('Allow location access to clock in at the office.');
    expect(messageFor('already_clocked_in')).toBe("You're already clocked in.");
    expect(messageFor('not_clocked_in')).toBe("You haven't clocked in today.");
    expect(messageFor('early_out_needed')).toBe('Ask your line manager before leaving early.');
    expect(messageFor('not_working_day')).toBe("Today isn't a working day.");
    expect(messageFor('forbidden')).toBe("You don't have permission to do that.");
    expect(messageFor('invite_invalid')).toBe(
      "This invitation link isn't valid. Ask your admin for a new one.",
    );
    expect(messageFor('invite_expired')).toBe(
      'This invitation has expired. Ask your admin for a new one.',
    );
    expect(messageFor('rate_limited')).toBe('Too many requests. Try again in a few minutes.');
    expect(messageFor('offline')).toBe('No connection. Check your signal and try again.');
  });

  it('falls back to the generic copy for anything else', () => {
    expect(messageFor('server')).toBe('Something went wrong. Try again.');
    expect(messageFor('bad_request')).toBe('Something went wrong. Try again.');
  });
});
