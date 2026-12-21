import { createHash, timingSafeEqual } from 'node:crypto';
import type { RoleSet } from '../src/types';
import type { Store } from './lib/store';
import { ApiError } from './lib/errors';
import { siteUrl } from './lib/env';
import { sendTemplate, type MailOpts } from './lib/mail';
import { acceptInvite, type InviteAuth } from './invite';

/** What a person holding an invitation link may see and do before they have an account. */
export type JoinInput = { id: string; token: string } & ({ action: 'look' | 'ask' } | { action?: undefined; password: string });
export type JoinView =
  | { state: 'ready'; firstName: string; lastName: string; position: string; email: string; manager: string; inviter: string }
  | { state: 'expired'; inviter: string; asked: boolean }
  | { state: 'used' };

interface Row { emailLower: string; firstName: string; lastName: string; position?: string; reportingManager?: string; tokenHash?: string; expiresAt: number; createdBy: string; usedAt?: number; askedAt?: number }
interface Pub { firstName?: string; lastName?: string; email?: string; archived?: boolean }
const DAY_MS = 86_400_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function join(store: Store, auth: InviteAuth, input: JoinInput, opts: MailOpts = {}): Promise<JoinView | { email: string } | { told: string }> {
  if (!input?.action) return acceptInvite(store, auth, input as { id: string; token: string; password: string });
  if (input.action !== 'look' && input.action !== 'ask') throw new ApiError('bad_request');
  const row = await holding(store, input.id, input.token);
  const now = store.now().getTime();
  const inviter = await person(store, row.createdBy);
  if (input.action === 'look') {
    if (row.usedAt) return { state: 'used' };
    if (now > row.expiresAt) return { state: 'expired', inviter: inviter?.firstName ?? '', asked: !!row.askedAt && now - row.askedAt < DAY_MS };
    const boss = row.reportingManager ? await person(store, row.reportingManager) : null;
    return { state: 'ready', firstName: row.firstName, lastName: row.lastName, position: row.position ?? '', email: row.emailLower, manager: boss ? `${boss.firstName ?? ''} ${boss.lastName ?? ''}`.trim() : '', inviter: inviter?.firstName ?? '' };
  }

  if (row.usedAt || now <= row.expiresAt) throw new ApiError('bad_request');
  // Once a day for each invitation: asking again changes nothing and sends nothing.
  const told = inviter?.firstName ?? '';
  const tx = await store.transaction<number>(`invites/${input.id}/askedAt`, (cur) => (typeof cur === 'number' && now - cur < DAY_MS ? undefined : now));
  if (!tx.committed) return { told };
  const link = `${(opts.baseUrl ?? siteUrl()).replace(/\/+$/, '')}/directory?show=invited`;
  const name = `${row.firstName} ${row.lastName}`.trim();
  // The email is a nudge; the request also shows on the People screen, so a failed email loses nothing.
  await Promise.all((await adminsToTell(store, row.createdBy)).map((to) => sendTemplate(to, 'newLink', { name, link }, opts)));
  return { told };
}

/** The invitation, only for someone who holds its link. Everything else gets the same answer. */
async function holding(store: Store, id: unknown, token: unknown): Promise<Row> {
  if (typeof id !== 'string' || !ID_RE.test(id) || typeof token !== 'string' || !token || token.length > 200) throw new ApiError('invite_invalid');
  const row = await store.get<Row>(`invites/${id}`);
  if (typeof row?.tokenHash !== 'string') throw new ApiError('invite_invalid');
  const want = Buffer.from(row.tokenHash, 'hex'); const got = createHash('sha256').update(token).digest();
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new ApiError('invite_invalid');
  return row;
}
async function person(store: Store, uid: string): Promise<Pub | null> {
  const p = ID_RE.test(uid) ? await store.get<Pub>(`usersPublic/${uid}`) : null;
  return p && p.archived !== true ? p : null;
}
/** Whoever sent the invitation if they are still an admin, otherwise every admin. */
async function adminsToTell(store: Store, createdBy: string): Promise<string[]> {
  const roles = (await store.get<Record<string, RoleSet>>('roles')) ?? {};
  const uids = roles[createdBy]?.admin && (await person(store, createdBy)) ? [createdBy] : Object.keys(roles).filter((u) => roles[u]?.admin);
  const people = await Promise.all(uids.map((u) => person(store, u)));
  return people.flatMap((p) => (p?.email ? [p.email] : []));
}
