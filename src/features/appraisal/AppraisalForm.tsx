import { useState, type CSSProperties } from 'react';
import { Card, Badge, Button } from '@/components/ui';
import { businessDate } from '@/domain/time';
import { kpiTotals, provisionalScore, gradeForPercent, STAGE_LABEL } from '@/domain/appraisal';
import * as api from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import type { Appraisal, AppraisalStage, Employee } from '@/types';

type Rater = 'staff' | 'pm' | 'manager';

function RatingCell({ value, editable, onChange }: { value?: number; editable: boolean; onChange: (v: number | undefined) => void }) {
  if (!editable) return <span className="tnum" style={{ fontWeight: 700 }}>{typeof value === 'number' ? value : '—'}</span>;
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
      style={{ padding: '.3rem .4rem', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--card)', fontFamily: 'inherit', fontSize: '.8rem' }}>
      <option value="">–</option>
      {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  );
}

export function AppraisalForm({ a, me, staff, onClose }: { a: Appraisal; me: Employee; staff: Employee[]; onClose: () => void }) {
  const [draft, setDraft] = useState<Appraisal>(() => structuredClone(a));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The person being appraised. HR/Admin are appraised like anyone else; when the
  // appraisee IS an admin, an executive (not another admin) signs off, to avoid self-sign-off.
  const appraisee = staff.find((s) => s.uid === a.uid);
  const appraiseeIsAdmin = !!appraisee?.roles?.admin;
  const canSignOff = appraiseeIsAdmin ? !!me.roles.executive : !!me.roles.admin;

  // Editability is driven by the CURRENT stage and whether the viewer holds that
  // stage's role — never by a fixed precedence. This is what lets one person who is
  // both (say) project manager and line manager act at each stage in turn.
  const editEmployee = a.stage === 'employee' && me.uid === a.uid;
  const editPm = a.stage === 'pm' && me.uid === a.pmUid;
  const editManager = a.stage === 'manager' && me.uid === a.lineManagerUid;
  const editHr = a.stage === 'hr' && canSignOff;
  const anyEdit = editEmployee || editPm || editManager || editHr;

  const nameOf = (uid?: string) => { const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : '—'; };
  const empName = nameOf(a.uid);

  const setKpi = (i: number, rater: Rater, v: number | undefined) =>
    setDraft((d) => ({ ...d, kpis: d.kpis.map((r, idx) => idx === i ? { ...r, [rater]: v } : r) }));
  const setQual = (si: number, ii: number, rater: 'staff' | 'manager', v: number | undefined) =>
    setDraft((d) => ({ ...d, qualitative: d.qualitative.map((s, x) => x !== si ? s : { ...s, items: s.items.map((it, y) => y === ii ? { ...it, [rater]: v } : it) }) }));

  const kt = kpiTotals(draft); const prov = provisionalScore(draft);

  function recipientsFor(stage: AppraisalStage): Employee[] {
    if (stage === 'pm' && draft.pmUid) return staff.filter((s) => s.uid === draft.pmUid);
    if (stage === 'manager' && draft.lineManagerUid) return staff.filter((s) => s.uid === draft.lineManagerUid);
    if (stage === 'hr') return appraiseeIsAdmin ? staff.filter((s) => s.roles?.executive) : staff.filter((s) => s.roles?.admin);
    if (stage === 'complete') return staff.filter((s) => s.uid === draft.uid);
    return [];
  }

  async function submit() {
    setBusy(true); setError('');
    const today = businessDate();
    try {
      if (editEmployee) {
        const next: AppraisalStage = draft.pmUid ? 'pm' : draft.lineManagerUid ? 'manager' : 'hr';
        await api.advanceAppraisal(a.uid, a.id, {
          kpis: draft.kpis, qualitative: draft.qualitative, position: draft.position, qualification: draft.qualification,
          yearsInPosition: draft.yearsInPosition, employeeComment: draft.employeeComment, submittedEmployeeAt: today,
        }, next, 'appraisal.employee_submitted');
        notifyApprovers(recipientsFor(next), 'appraisal', empName, `${empName}'s appraisal needs your input.`);
      } else if (editPm) {
        const next: AppraisalStage = draft.lineManagerUid ? 'manager' : 'hr';
        await api.advanceAppraisal(a.uid, a.id, { kpis: draft.kpis, submittedPmAt: today }, next, 'appraisal.pm_submitted');
        notifyApprovers(recipientsFor(next), 'appraisal', empName, `${empName}'s appraisal needs your input.`);
      } else if (editManager) {
        await api.advanceAppraisal(a.uid, a.id, {
          kpis: draft.kpis, qualitative: draft.qualitative, strengths: draft.strengths ?? [], improvements: draft.improvements ?? [],
          lineManagerRecommendation: draft.lineManagerRecommendation, submittedManagerAt: today,
        }, 'hr', 'appraisal.manager_submitted');
        notifyApprovers(recipientsFor('hr'), 'appraisal', empName, `${empName}'s appraisal is ready for HR sign-off.`);
      } else if (editHr) {
        const percent = typeof draft.finalScore === 'number' ? draft.finalScore : (prov?.percent ?? 0);
        await api.advanceAppraisal(a.uid, a.id, {
          finalScore: percent, finalGrade: gradeForPercent(percent), hrSignOff: draft.hrSignOff, completedAt: today,
        }, 'complete', 'appraisal.completed');
        notifyApprovers(recipientsFor('complete'), 'appraisal', empName, `Your ${draft.cycleName} appraisal is complete. Final score: ${percent}% (${gradeForPercent(percent)}).`);
      }
      onClose();
    } catch { setError('Could not save. Check you have an account and the rules are published, then try again.'); setBusy(false); }
  }

  const submitLabel = editEmployee ? (draft.pmUid ? 'Submit to Project Manager' : draft.lineManagerUid ? 'Submit to Line Manager' : 'Submit to HR')
    : editPm ? (draft.lineManagerUid ? 'Submit to Line Manager' : 'Submit to HR')
    : editManager ? 'Submit to HR' : editHr ? 'Complete & send to employee' : '';

  return (
    <div style={overlay} onClick={onClose}>
      <div style={sheet} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '.6rem', marginBottom: '.3rem' }}>
          <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>Appraisal — {empName}</div>
          <Badge status={a.stage === 'complete' ? 'present' : 'late'} label={STAGE_LABEL[a.stage]} />
          <button onClick={onClose} style={{ marginLeft: 'auto', background: 'none', border: 0, fontSize: '1.4rem', color: 'var(--ink-3)', cursor: 'pointer' }}>×</button>
        </div>
        <div className="muted" style={{ fontSize: '.78rem', marginBottom: '1rem' }}>{draft.cycleName} · {draft.period || '—'}</div>

        {/* Personal */}
        <Card style={{ marginBottom: '.9rem' }}>
          <div style={sectionTitle}>1. Personal</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '.5rem' }}>
            <KV label="Department" value={staff.find((s) => s.uid === a.uid)?.department} />
            <KV label="Line manager" value={nameOf(a.lineManagerUid)} />
            <Field label="Position" v={draft.position} editable={editEmployee} onChange={(v) => setDraft((d) => ({ ...d, position: v }))} />
            <Field label="Years in position" v={draft.yearsInPosition} editable={editEmployee} onChange={(v) => setDraft((d) => ({ ...d, yearsInPosition: v }))} />
            <Field label="Highest qualification" v={draft.qualification} editable={editEmployee} onChange={(v) => setDraft((d) => ({ ...d, qualification: v }))} />
          </div>
        </Card>

        {/* Section 2 — KPIs */}
        <Card style={{ marginBottom: '.9rem' }}>
          <div style={sectionTitle}>2. Key tasks & objectives (0–5)</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={table}>
              <thead><tr><Th>Key result area</Th><Th>Target</Th><Th>Staff</Th><Th>PM</Th><Th>Manager</Th></tr></thead>
              <tbody>
                {draft.kpis.map((r, i) => (
                  <tr key={i}>
                    <Td><b style={{ fontSize: '.78rem' }}>{r.kra}</b><div className="muted" style={{ fontSize: '.68rem' }}>{r.kpi}</div></Td>
                    <Td><span className="muted" style={{ fontSize: '.68rem' }}>{r.target}</span></Td>
                    <Td><RatingCell value={r.staff} editable={editEmployee} onChange={(v) => setKpi(i, 'staff', v)} /></Td>
                    <Td><RatingCell value={r.pm} editable={editPm} onChange={(v) => setKpi(i, 'pm', v)} /></Td>
                    <Td><RatingCell value={r.manager} editable={editManager} onChange={(v) => setKpi(i, 'manager', v)} /></Td>
                  </tr>
                ))}
                <tr><Td><b>Total</b></Td><Td /><Td><b>{kt.staff}</b></Td><Td><b>{kt.pm}</b></Td><Td><b>{kt.manager}</b></Td></tr>
              </tbody>
            </table>
          </div>
        </Card>

        {/* Section 3 — Qualitative */}
        {draft.qualitative.map((s, si) => (
          <Card key={s.key} style={{ marginBottom: '.9rem' }}>
            <div style={sectionTitle}>{s.title} (0–5)</div>
            <div style={{ overflowX: 'auto' }}>
              <table style={table}>
                <thead><tr><Th>Attribute</Th><Th>Staff</Th><Th>Manager</Th></tr></thead>
                <tbody>
                  {s.items.map((it, ii) => (
                    <tr key={ii}>
                      <Td style={{ fontSize: '.78rem' }}>{it.item}</Td>
                      <Td><RatingCell value={it.staff} editable={editEmployee} onChange={(v) => setQual(si, ii, 'staff', v)} /></Td>
                      <Td><RatingCell value={it.manager} editable={editManager} onChange={(v) => setQual(si, ii, 'manager', v)} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ))}

        {/* Section 4/6 — manager narrative */}
        <Card style={{ marginBottom: '.9rem' }}>
          <div style={sectionTitle}>Line manager’s assessment</div>
          <AreaList label="Key strengths" items={draft.strengths ?? ['', '']} editable={editManager} onChange={(arr) => setDraft((d) => ({ ...d, strengths: arr }))} />
          <AreaList label="Areas to improve" items={draft.improvements ?? ['', '']} editable={editManager} onChange={(arr) => setDraft((d) => ({ ...d, improvements: arr }))} />
          <Area label="Recommendation / remark" v={draft.lineManagerRecommendation} editable={editManager} onChange={(v) => setDraft((d) => ({ ...d, lineManagerRecommendation: v }))} />
        </Card>

        {/* Section 5 — employee comment */}
        <Card style={{ marginBottom: '.9rem' }}>
          <div style={sectionTitle}>Employee comments</div>
          <Area label="Your comments" v={draft.employeeComment} editable={editEmployee} onChange={(v) => setDraft((d) => ({ ...d, employeeComment: v }))} />
        </Card>

        {/* HR / outcome */}
        <Card style={{ marginBottom: '.9rem' }}>
          <div style={sectionTitle}>HR sign-off & outcome</div>
          {prov && <div className="muted" style={{ fontSize: '.78rem', marginBottom: '.5rem' }}>Provisional overall (average of all ratings): <b>{prov.percent}% · {prov.grade}</b>. HR’s official formula can override this.</div>}
          {editHr ? (
            <>
              <Field label="Final overall score (%)" v={draft.finalScore != null ? String(draft.finalScore) : (prov ? String(prov.percent) : '')} editable
                onChange={(v) => setDraft((d) => ({ ...d, finalScore: v === '' || v == null ? undefined : Number(v) }))} />
              <Area label="HR sign-off note" v={draft.hrSignOff} editable onChange={(v) => setDraft((d) => ({ ...d, hrSignOff: v }))} />
            </>
          ) : a.stage === 'complete' ? (
            <div style={{ fontSize: '.9rem', fontWeight: 800 }}>Final: {a.finalScore}% · {a.finalGrade}{a.hrSignOff ? <div className="muted" style={{ fontSize: '.76rem', fontWeight: 400, marginTop: '.3rem' }}>{a.hrSignOff}</div> : null}</div>
          ) : <div className="muted" style={{ fontSize: '.78rem' }}>Completed after HR sign-off.</div>}
        </Card>

        {error && <div style={{ color: 'var(--red)', fontSize: '.78rem', marginBottom: '.6rem' }}>{error}</div>}
        <div style={{ display: 'flex', gap: '.5rem', justifyContent: 'flex-end', position: 'sticky', bottom: 0, background: 'var(--card)', paddingTop: '.6rem' }}>
          <Button variant="ghost" onClick={onClose}>{anyEdit ? 'Cancel' : 'Close'}</Button>
          {anyEdit && <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button>}
        </div>
      </div>
    </div>
  );
}

function KV({ label, value }: { label: string; value?: string }) {
  return <div><div style={lbl}>{label}</div><div style={{ fontSize: '.84rem', fontWeight: 600 }}>{value || '—'}</div></div>;
}
function Field({ label, v, editable, onChange }: { label: string; v?: string; editable: boolean; onChange: (v: string) => void }) {
  return <div><div style={lbl}>{label}</div>{editable ? <input value={v ?? ''} onChange={(e) => onChange(e.target.value)} style={inp} /> : <div style={{ fontSize: '.84rem', fontWeight: 600 }}>{v || '—'}</div>}</div>;
}
function Area({ label, v, editable, onChange }: { label: string; v?: string; editable: boolean; onChange: (v: string) => void }) {
  return <div style={{ marginTop: '.5rem' }}><div style={lbl}>{label}</div>{editable ? <textarea value={v ?? ''} onChange={(e) => onChange(e.target.value)} rows={2} style={{ ...inp, resize: 'vertical' }} /> : <div style={{ fontSize: '.82rem', whiteSpace: 'pre-wrap' }}>{v || '—'}</div>}</div>;
}
function AreaList({ label, items, editable, onChange }: { label: string; items: string[]; editable: boolean; onChange: (a: string[]) => void }) {
  const two = [items[0] ?? '', items[1] ?? ''];
  return (
    <div style={{ marginTop: '.5rem' }}>
      <div style={lbl}>{label}</div>
      {two.map((t, i) => editable
        ? <input key={i} value={t} onChange={(e) => { const n = [...two]; n[i] = e.target.value; onChange(n); }} style={{ ...inp, marginBottom: '.3rem' }} placeholder={`${i + 1}.`} />
        : <div key={i} style={{ fontSize: '.82rem' }}>{t ? `${i + 1}. ${t}` : null}</div>)}
    </div>
  );
}

const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(10,15,34,.5)', zIndex: 60, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', overflowY: 'auto', padding: '1rem' };
const sheet: CSSProperties = { width: 'min(860px, 100%)', background: 'var(--card)', borderRadius: 18, padding: '1.3rem', margin: 'auto' };
const sectionTitle: CSSProperties = { fontWeight: 800, fontSize: '.9rem', marginBottom: '.7rem' };
const lbl: CSSProperties = { fontSize: '.7rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: '.25rem' };
const inp: CSSProperties = { width: '100%', padding: '.5rem .65rem', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--soft)', fontFamily: 'inherit', fontSize: '.82rem', color: 'var(--ink)' };
const table: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: '.8rem', minWidth: 420 };
function Th({ children }: { children?: React.ReactNode }) { return <th style={{ textAlign: 'left', fontSize: '.64rem', textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-3)', fontWeight: 800, padding: '.45rem .5rem' }}>{children}</th>; }
function Td({ children, style }: { children?: React.ReactNode; style?: CSSProperties }) { return <td style={{ padding: '.5rem .5rem', borderTop: '1px solid var(--line-2)', verticalAlign: 'top', ...style }}>{children}</td>; }
