import { useState } from 'react';
import type { Employee, Role, RoleSet } from '@/types';
import { fmtDay } from '@/domain/dates';
import { leaveTypesFor } from '@/domain/leave';
import { businessDate } from '@/domain/time';
import { reasonFor } from '@/services/api';
import { saveLeaveEntitlements, saveProfile, setArchived, setRoles } from '@/services/db';
import { cleanPhone } from '@/domain/day';
import { callDay, useMyPhone } from '@/services/day';
import { useLeaveEntitlements, useLeaveTypes } from '@/services/hooks';
import { Button, useToast } from '@/ui/components';
import { Onboard } from './Onboard';
import { ANNUAL_BY_GRADE } from '@/domain/leave';
import { full, ManagerOptions, useAct } from './shared';

const ROLES: [Role, string, string][] = [
  ['manager', 'Team views', 'Sees the team screens before anyone reports to them.'],
  ['hr', 'HR', 'Final leave approval, time fixes, appraisals and leave reasons.'],
  ['admin', 'Admin', 'People, access, settings and the activity log. No leave reasons or appraisal scores.'],
  ['executive', 'Executive', 'Read only view of the whole company. Doesn’t clock in.'],
];
type Details = Pick<Employee, 'firstName' | 'lastName' | 'department' | 'position'> & { gender: string };

export function PersonEditor({ me, p, staff, onGone }: { me: Employee; p: Employee; staff: Employee[]; onGone: () => void }) {
  const { show } = useToast();
  const { busy, act } = useAct();
  const types = leaveTypesFor(useLeaveTypes(), p.gender);
  const saved = useLeaveEntitlements(p.uid);
  const [mgr, setMgr] = useState(p.reportingManager ?? '');
  const [roles, pickRoles] = useState<RoleSet>(p.roles);
  const [days, setDays] = useState<Record<string, number>>({});
  const [info, setInfo] = useState<Details>({ firstName: p.firstName, lastName: p.lastName, department: p.department, position: p.position, gender: p.gender ?? '' });
  const savedPhone = useMyPhone(p.uid) ?? p.phone ?? '';
  const [typedPhone, setPhone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [heir, setHeir] = useState(p.reportingManager && p.reportingManager !== me.uid ? p.reportingManager : '');
  const [saving, setSaving] = useState(false);

  const self = p.uid === me.uid;
  if (p.archived) {
    return (
      <div className="adm__ed">
        <p>{p.archivedAt ? `Archived on ${fmtDay(businessDate(new Date(p.archivedAt)))}. ` : ''}{p.firstName} can’t sign in. Attendance, leave and appraisals are kept.</p>
        <Button busy={!!busy} onClick={async () => { if (await act('restore', () => setArchived(p.uid, false), `${full(p)} can sign in again.`)) onGone(); }}>Restore</Button>
      </div>
    );
  }

  const daysOf = (id: string, std: number) => days[id] ?? saved[id] ?? std;
  const changedRoles = ROLES.filter(([k]) => !!roles[k] !== !!p.roles[k]);
  const changedDays = types.filter((t) => t.id in days && days[t.id] !== (saved[t.id] ?? t.days));
  const newInfo = info.firstName.trim() !== p.firstName || info.lastName.trim() !== p.lastName || info.department.trim() !== p.department || info.position.trim() !== p.position || info.gender !== (p.gender ?? '');
  const phone = typedPhone ?? savedPhone; const newPhone = phone.trim() !== savedPhone; const badPhone = newPhone && cleanPhone(phone) === null;
  const newMgr = mgr !== (p.reportingManager ?? '');
  const boss = staff.find((s) => s.uid === mgr);
  const diff = [
    ...changedRoles.map(([k, l]) => `${roles[k] ? 'gains' : 'loses'} ${l}`), ...(newMgr ? [`reports to ${boss ? full(boss) : 'nobody'}`] : []),
    ...changedDays.map((t) => `gets ${days[t.id]} days of ${t.name.toLowerCase()} leave`), ...(newInfo ? ['has new details'] : []),
    ...(newPhone ? [phone.trim() ? 'has a new phone number' : 'loses their phone number'] : []),
  ];
  const named = info.firstName.trim() && info.lastName.trim();
  const team = staff.filter((s) => s.reportingManager === p.uid && !s.archived);

  // One part at a time, so a refusal never hides what did save: the live list then shows what is left.
  const save = async () => {
    setSaving(true);
    try {
      if (newMgr) await saveProfile(p.uid, { reportingManager: mgr || null });
      if (changedRoles.length) await setRoles(p.uid, roles);
      if (changedDays.length) await saveLeaveEntitlements(p.uid, { ...saved, ...Object.fromEntries(changedDays.map((t) => [t.id, days[t.id]])) });
      if (newInfo) await saveProfile(p.uid, { firstName: info.firstName.trim(), lastName: info.lastName.trim(), department: info.department.trim(), position: info.position.trim(), gender: info.gender || null });
      if (newPhone) { await callDay({ action: 'phone.save', uid: p.uid, phone }); setPhone(null); }
      show('Saved.');
    } catch (e) { show(reasonFor(e, 'Not everything saved. What’s left is still listed here.'), 'error'); } finally { setSaving(false); }
  };
  const dayInput = (t: { id: string; name: string; days: number }) => (
    <div key={t.id} className="adm__fields"><label>{t.name} leave, days a year<input type="number" min={0} max={366} value={daysOf(t.id, t.days)} onChange={(e) => setDays({ ...days, [t.id]: Math.max(0, Math.min(366, Math.round(Number(e.target.value)) || 0)) })} /><small>Everyone else gets {t.days}.</small></label>
      {t.id === 'annual' && <span className="adm__grades" role="group" aria-label="Set by grade">{ANNUAL_BY_GRADE.map(([g, n]) => <button key={g} type="button" aria-pressed={daysOf(t.id, t.days) === n} onClick={() => setDays({ ...days, [t.id]: n })}>{g}: {n}</button>)}</span>}
    </div>
  );
  const text = (k: 'firstName' | 'lastName' | 'position' | 'department', label: string, max: number) => <label>{label}<input value={info[k]} maxLength={max} onChange={(e) => setInfo({ ...info, [k]: e.target.value })} /></label>;

  return (
    <div className="adm__ed">
      <div className="adm__two">
        <div className="adm__fields">
          <label>Reports to<select value={mgr} onChange={(e) => setMgr(e.target.value)}><ManagerOptions me={me.uid} staff={staff} subject={p.uid} current={p.reportingManager} /></select>{!mgr && !roles.executive && <small>With nobody here, leave goes straight to HR.</small>}</label>
          {types.slice(0, 1).map(dayInput)}
          <details><summary>Name, phone, job and other leave</summary>
            <div className="adm__fields">
              {text('firstName', 'First name', 60)}{text('lastName', 'Last name', 60)}{text('position', 'Job', 80)}{text('department', 'Department', 80)}
              <label>Phone number<input type="tel" maxLength={30} value={phone} aria-invalid={badPhone} onChange={(e) => setPhone(e.target.value)} /><small>{badPhone ? 'That doesn’t look like a phone number.' : 'For roll call. Only HR, admin and executives can see it.'}</small></label>
              <label>Gender<select value={info.gender} onChange={(e) => setInfo({ ...info, gender: e.target.value })}><option value="">Not set</option><option value="female">Female</option><option value="male">Male</option></select><small>Only decides which leave types they see.</small></label>
              {types.slice(1).map(dayInput)}
              <p className="adm__muted">Signs in as {p.email}. That can’t be changed here.</p>
            </div>
          </details>
        </div>
        <fieldset><legend>Access</legend><p className="adm__muted">Everyone can use their own attendance, leave and appraisal.</p>
          {ROLES.map(([k, l, d]) => {
            const lock = self && (k === 'admin' ? 'You can’t remove your own admin access.' : k !== 'manager' && !p.roles[k] ? 'You can’t give this to yourself.' : '');
            return <label key={k} className="adm__opt"><input type="checkbox" checked={!!roles[k]} disabled={!!lock} onChange={(e) => pickRoles({ ...roles, [k]: e.target.checked })} /><span><b>{l}</b><small>{lock || d}</small></span></label>;
          })}
        </fieldset>
      </div>
      <Onboard p={p} />
      <div className="adm__save"><p>{diff.length ? <><b>{p.firstName}</b> {diff.join(', ')}.</> : <span className="adm__muted">No changes yet.</span>}</p><Button disabled={!diff.length || !named || badPhone || !!busy} busy={saving} onClick={() => void save()}>Save changes</Button></div>
      {self ? null : !confirm ? <button type="button" className="adm__link" onClick={() => setConfirm(true)}>Archive {p.firstName}</button> : (
        <div className="adm__note" role="group" aria-label={`Archive ${full(p)}`}>
          <b>Archive {full(p)}?</b><p>{p.firstName} is signed out and can’t come back in. All records are kept, and you can restore {p.firstName} later.</p>
          {team.length > 0 && <label>{team.length === 1 ? `${team[0].firstName} reports` : `${team.length} people report`} to {p.firstName}. Who do they report to next?<select value={heir} onChange={(e) => setHeir(e.target.value)}><ManagerOptions me={me.uid} staff={staff} subject={p.uid} /></select></label>}
          <div className="adm__acts"><Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button><Button busy={!!busy} onClick={async () => { if (await act('archive', () => setArchived(p.uid, true, team.length ? heir || null : undefined), `${full(p)} is archived.`)) onGone(); }}>Archive</Button></div>
        </div>
      )}
    </div>
  );
}
