import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { RoleSet } from '../src/types';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { assertValidManager } from './lib/manager';
import { sendTemplate, type MailSender } from './lib/mail';
import { siteUrl } from './lib/env';

export type InviteInput = {
  email: string; firstName: string; lastName: string; roles: RoleSet;
  reportingManager?: string; department?: string; position?: string; gender?: 'male' | 'female';
};

export interface InviteOpts { baseUrl?: string; domain?: string; send?: MailSender }
export interface InviteAuth { createUser(email: string, password: string, displayName: string): Promise<string> }

interface InviteRow {
  emailLower: string; firstName: string; lastName: string; roles: RoleSet;
  reportingManager?: string; department?: string; position?: string; gender?: 'male' | 'female';
  tokenHash: string; expiresAt: number; createdBy: string; usedAt?: number;
}

const WEEK_MS = 7 * 86_400_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ROLE_KEYS = ['employee', 'manager', 'admin'] as const;
const sha = (s: string) => createHash('sha256').update(s).digest();
const str = (v: unknown): v is string => typeof v === 'string';
const clean = (v: unknown, max = 100) => (str(v) ? v.trim().slice(0, max) : '');

const domain = () => (process.env.ALLOWED_EMAIL_DOMAIN || 'acedconsulting.com').toLowerCase();

export async function createInvite(
  store: Store, caller: Caller, input: InviteInput, opts: InviteOpts = {},
): Promise<{ id: string; link?: string; emailed: boolean }> {
  if (!caller.roles.admin) throw new ApiError('forbidden');
  const email = clean(input?.email, 254).toLowerCase();
  const firstName = clean(input?.firstName);
  const lastName = clean(input?.lastName);
  if (!email || !firstName || !lastName || !/^[^@\s]+@[^@\s]+$/.test(email)) throw new ApiError('bad_request');
  if (!email.endsWith(`@${(opts.domain ?? domain()).toLowerCase()}`)) throw new ApiError('bad_request');

  const roles: RoleSet = { employee: true };
  const given = (input.roles ?? {}) as Record<string, unknown>;
  // Private-data roles are never part of an invite: they are granted with roles.set after
  // the person joins (audited, and an admin cannot give them to themselves there).
  if (given.hr === true || given.executive === true) throw new ApiError('bad_request');
  for (const k of ROLE_KEYS) if (given[k] === true) roles[k] = true;

  const token = randomBytes(32).toString('base64url');
  const id = store.newId();
  const row: Record<string, unknown> = {
    emailLower: email, firstName, lastName, roles,
    tokenHash: sha(token).toString('hex'),
    expiresAt: store.now().getTime() + WEEK_MS,
    createdBy: caller.uid,
  };
  const mgrGiven = clean(input.reportingManager);
  if (mgrGiven) row.reportingManager = await assertValidManager(store, caller, mgrGiven);
  for (const k of ['department', 'position'] as const) {
    const v = clean(input[k]);
    if (v) row[k] = v;
  }
  if (input.gender === 'male' || input.gender === 'female') row.gender = input.gender;

  await store.update({
    [`invites/${id}`]: row,
    ...auditUpdate(store, caller.uid, 'invite.created', { inviteId: id, email, roles, ...(row.reportingManager ? { reportingManager: row.reportingManager } : {}) }),
  });
  const link = `${(opts.baseUrl ?? siteUrl()).replace(/\/+$/, '')}/join?i=${id}&t=${token}`;
  // The link is a bearer secret: hand it back only when the email could not be sent,
  // as the admin's fallback. Once emailed, only the invitee holds it.
  const emailed = await sendTemplate(email, 'invite', { name: firstName, link }, { send: opts.send, domain: opts.domain });
  return emailed ? { id, emailed } : { id, link, emailed };
}

export async function acceptInvite(
  store: Store, auth: InviteAuth, input: { id: string; token: string; password: string },
): Promise<{ email: string }> {
  if (!str(input?.id) || !ID_RE.test(input.id) || !str(input.token) || !input.token || input.token.length > 200) {
    throw new ApiError('invite_invalid');
  }
  if (!str(input.password) || input.password.length < 8 || input.password.length > 200) throw new ApiError('bad_request');

  const inv = await store.get<InviteRow>(`invites/${input.id}`);
  if (!inv || typeof inv.tokenHash !== 'string') throw new ApiError('invite_invalid');
  const want = Buffer.from(inv.tokenHash, 'hex');
  const got = sha(input.token);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new ApiError('invite_invalid');
  if (inv.usedAt !== undefined && inv.usedAt !== null) throw new ApiError('invite_invalid');
  const now = store.now().getTime();
  if (now > inv.expiresAt) throw new ApiError('invite_expired');

  // Claim: only one caller can move usedAt from empty to a time.
  const claim = await store.transaction<number>(`invites/${input.id}/usedAt`, (cur) =>
    cur === null ? now : undefined);
  if (!claim.committed || claim.value !== now) throw new ApiError('invite_invalid');

  let uid: string;
  try {
    uid = await auth.createUser(inv.emailLower, input.password, `${inv.firstName} ${inv.lastName}`);
  } catch {
    // Release the claim; an email that already has an account cannot be invited again.
    await store.update({ [`invites/${input.id}/usedAt`]: null });
    throw new ApiError('invite_invalid');
  }

  const pub: Record<string, unknown> = {
    firstName: inv.firstName, lastName: inv.lastName, email: inv.emailLower, emailLower: inv.emailLower,
    department: inv.department ?? '', position: inv.position ?? '', status: 'active',
  };
  // The manager may have been archived or deleted since the invite: drop it rather than fail.
  if (inv.reportingManager) {
    const mgr = await store.get<{ archived?: boolean }>(`usersPublic/${inv.reportingManager}`);
    if (mgr && mgr.archived !== true && inv.reportingManager !== uid) pub.reportingManager = inv.reportingManager;
  }
  if (inv.gender) pub.gender = inv.gender;
  await store.update({
    [`usersPublic/${uid}`]: pub,
    [`roles/${uid}`]: inv.roles,
    ...auditUpdate(store, uid, 'invite.accepted', { inviteId: input.id }),
  });
  return { email: inv.emailLower };
}

export type ImportRow = InviteInput;
export type ImportResultRow = { email: string; ok: boolean; link?: string; emailed?: boolean; error?: string };

/** Admin bulk import: one invite per row. */
export async function importInvites(
  store: Store, caller: Caller, input: { rows: ImportRow[] }, opts: InviteOpts = {},
): Promise<{ results: ImportResultRow[] }> {
  if (!caller.roles.admin) throw new ApiError('forbidden');
  const rows = input?.rows;
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 200) throw new ApiError('bad_request');
  const results: ImportResultRow[] = [];
  for (const r of rows) {
    const email = clean((r as InviteInput)?.email, 254).toLowerCase();
    try {
      const out = await createInvite(store, caller, { ...r, roles: { employee: true } }, opts);
      results.push({ email, ok: true, emailed: out.emailed, ...(out.link ? { link: out.link } : {}) });
    } catch (e) {
      results.push({ email, ok: false, error: e instanceof ApiError ? e.code : 'server' });
    }
  }
  return { results };
}
