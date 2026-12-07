import { useMemo, useState, type CSSProperties } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, Badge, Button, EmptyState, SkeletonList } from '@/components/ui';
import { IconAward } from '@/lib/icons';
import { canConfigure, myReports, isAppraised, seesCompanyWide } from '@/domain/permissions';
import { businessDate } from '@/domain/time';
import { qualitativeTemplate, STAGE_LABEL } from '@/domain/appraisal';
import { parseAppraisalDocx } from '@/services/docx';
import * as api from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import {
  useStaff, useMyAppraisals, useAllAppraisals, useManagerAppraisals, usePmAppraisals,
} from '@/services/hooks';
import { AppraisalForm } from './AppraisalForm';
import type { Appraisal, Employee, KpiRow } from '@/types';

const slug = (s: string) => s.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') || 'cycle';
const QUARTERS = [
  { q: 'Q1', range: 'January to March' },
  { q: 'Q2', range: 'April to June' },
  { q: 'Q3', range: 'July to September' },
  { q: 'Q4', range: 'October to December' },
];

export function AppraisalsPage() {
  const { user } = useAuth();
  const { staff } = useStaff();
  const isHR = user ? canConfigure(user.roles) : false;
  const companyWide = user ? seesCompanyWide(user.roles) : false; // admin or executive
  const reportUids = useMemo(() => (user && !companyWide ? myReports(user.uid, staff).map((s) => s.uid) : []), [user, companyWide, staff]);

  const my = useMyAppraisals(user?.uid ?? '');
  // Company-wide roles (admin/exec) read the whole collection; everyone else only
  // their own PM assignments and their direct reports.
  const all = useAllAppraisals(companyWide);
  const pmItems = usePmAppraisals(user?.uid ?? '', !!user && !companyWide);
  const mgrItems = useManagerAppraisals(reportUids);

  const [open, setOpen] = useState<Appraisal | null>(null);
  const [assigning, setAssigning] = useState(false);
  if (!user) return null;

  const nameOf = (uid: string) => { const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : uid; };
  const appraiseeIsAdmin = (a: Appraisal) => !!staff.find((s) => s.uid === a.uid)?.roles?.admin;

  // Pool of appraisals this person can see, de-duplicated.
  const seen = new Set<string>();
  const pool = (companyWide ? all.appraisals : [...pmItems, ...mgrItems]).filter((a) => {
    const k = `${a.uid}/${a.id}`; if (seen.has(k)) return false; seen.add(k); return true;
  });

  // Can I act on this appraisal AT ITS CURRENT STAGE? One gate, so a multi-role
  // person is only ever offered the stage that is actually theirs right now.
  const iActNow = (a: Appraisal) =>
    a.stage === 'pm' ? user.uid === a.pmUid
      : a.stage === 'manager' ? user.uid === a.lineManagerUid
        : a.stage === 'hr' ? (appraiseeIsAdmin(a) ? !!user.roles.executive : !!user.roles.admin)
          : false;
  const toScore = pool.filter(iActNow);

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', marginBottom: '1.05rem', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: '1.3rem', letterSpacing: '-.02em' }}>Appraisals</div>
          <div style={{ color: 'var(--ink-2)', fontSize: '.8rem', marginTop: 3 }}>Quarterly performance review.</div>
        </div>
        {isHR && <Button onClick={() => setAssigning(true)}>Start an appraisal</Button>}
      </div>

      {toScore.length > 0 && (
        <Section title="Awaiting your input">
          {toScore.map((a) => <Row key={`${a.uid}/${a.id}`} a={a} who={nameOf(a.uid)} onOpen={() => setOpen(a)} cta={a.stage === 'hr' ? 'Sign off' : 'Score'} />)}
        </Section>
      )}

      <Section title="My appraisals">
        {my.loading ? <Card><SkeletonList rows={2} /></Card>
          : my.appraisals.length === 0 ? <Card><EmptyState icon={IconAward} title="No appraisals yet" hint="When HR starts your quarterly review, it will appear here for you to fill in." /></Card>
          : my.appraisals.map((a) => <Row key={a.id} a={a} who="You" onOpen={() => setOpen(a)} cta={a.stage === 'employee' ? 'Fill in' : 'View'} />)}
      </Section>

      {companyWide && (
        <Section title="All appraisals">
          {all.loading ? <Card><SkeletonList rows={3} /></Card>
            : all.appraisals.length === 0 ? <Card><EmptyState icon={IconAward} title="No appraisals started" hint="Use “Start an appraisal” to upload a form and send it to an employee." /></Card>
            : all.appraisals.map((a) => <Row key={`${a.uid}/${a.id}`} a={a} who={nameOf(a.uid)} onOpen={() => setOpen(a)} cta="Open" />)}
        </Section>
      )}

      {open && <AppraisalForm a={open} me={user} staff={staff} onClose={() => setOpen(null)} />}
      {assigning && <AssignPanel me={user} staff={staff} onClose={() => setAssigning(false)} />}
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: '1.2rem' }}>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.6rem' }}>{title}</div>
      <div style={{ display: 'grid', gap: '.5rem' }}>{children}</div>
    </div>
  );
}

function Row({ a, who, onOpen, cta }: { a: Appraisal; who: string; onOpen: () => void; cta: string }) {
  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', gap: '.7rem' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: '.86rem' }}>{who} · {a.cycleName}</div>
          <div className="muted" style={{ fontSize: '.72rem' }}>{a.period || '—'}</div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '.6rem' }}>
          <Badge status={a.stage === 'complete' ? 'present' : 'late'} label={STAGE_LABEL[a.stage]} />
          <button onClick={onOpen} style={{ background: 'var(--soft)', border: 0, borderRadius: 9, padding: '.4rem .8rem', fontWeight: 700, fontSize: '.74rem', color: 'var(--ink)', cursor: 'pointer' }}>{cta}</button>
        </div>
      </div>
    </Card>
  );
}

function AssignPanel({ me, staff, onClose }: { me: Employee; staff: Employee[]; onClose: () => void }) {
  const [empUid, setEmpUid] = useState('');
  const [cycleName, setCycleName] = useState('');
  const [period, setPeriod] = useState('');
  const [pmUid, setPmUid] = useState('');
  const [periodEdited, setPeriodEdited] = useState(false);
  const [kpis, setKpis] = useState<KpiRow[]>([]);
  const cycleOptions = useMemo(() => { const y = new Date().getFullYear(); return [y, y + 1].flatMap((yr) => QUARTERS.map((x) => `${x.q} ${yr}`)); }, []);
  const periodOptions = useMemo(() => { const y = new Date().getFullYear(); return [y, y + 1].flatMap((yr) => QUARTERS.map((x) => `${x.range} ${yr}`)); }, []);
  function onCycle(v: string) {
    setCycleName(v);
    if (!periodEdited) { const m = v.trim().match(/^Q([1-4])\s+(\d{4})$/i); if (m) setPeriod(`${QUARTERS[+m[1] - 1].range} ${m[2]}`); }
  }
  const [parsed, setParsed] = useState<{ position?: string; qualification?: string; yearsInPosition?: string }>({});
  const [parsing, setParsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const emp = staff.find((s) => s.uid === empUid);

  async function onFile(file: File) {
    setParsing(true); setError('');
    try {
      const r = await parseAppraisalDocx(file);
      setKpis(r.kpis);
      setParsed({ position: r.position, qualification: r.qualification, yearsInPosition: r.yearsInPosition });
      if (!period && r.period) setPeriod(r.period);
      if (!r.kpis.length) setError('No KPI rows found in that file — check it’s the ACED appraisal template, or add rows manually below.');
    } catch { setError('Could not read that file. Make sure it’s a .docx appraisal form.'); }
    finally { setParsing(false); }
  }
  const setKpi = (i: number, k: keyof KpiRow, v: string) => setKpis((p) => p.map((r, idx) => idx === i ? { ...r, [k]: v } : r));
  const addKpi = () => setKpis((p) => [...p, { kra: '', kpi: '', target: '' }]);
  const removeKpi = (i: number) => setKpis((p) => p.filter((_, idx) => idx !== i));

  async function send() {
    setError('');
    if (!emp) { setError('Choose an employee.'); return; }
    if (!cycleName.trim()) { setError('Enter a cycle name, e.g. "Q4 2026".'); return; }
    if (!kpis.length) { setError('Add at least one KPI row (or upload the form).'); return; }
    setBusy(true);
    const a: Appraisal = {
      id: slug(cycleName), uid: emp.uid, cycleName: cycleName.trim(), period: period.trim(), stage: 'employee',
      pmUid: pmUid || undefined, lineManagerUid: emp.reportingManager, hrUid: me.uid,
      position: parsed.position || emp.position, qualification: parsed.qualification, yearsInPosition: parsed.yearsInPosition,
      kpis: kpis.map((r) => ({ kra: r.kra, kpi: r.kpi, target: r.target })),
      qualitative: qualitativeTemplate(), createdAt: businessDate(),
    };
    try {
      await api.createAppraisal(a);
      notifyApprovers([emp], 'appraisal', `${emp.firstName} ${emp.lastName}`, `Your ${a.cycleName} appraisal is ready to fill in.`);
      onClose();
    } catch { setError('Could not start the appraisal. Ensure the rules are published and try again.'); setBusy(false); }
  }

  return (
    <div style={overlay} onClick={onClose}>
      <div style={sheet} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1rem' }}>
          <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>Start an appraisal</div>
          <button onClick={onClose} style={{ marginLeft: 'auto', background: 'none', border: 0, fontSize: '1.4rem', color: 'var(--ink-3)', cursor: 'pointer' }}>×</button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '.6rem' }}>
          <L label="Employee"><select value={empUid} onChange={(e) => setEmpUid(e.target.value)} style={inp}><option value="">— Choose —</option>{staff.filter((s) => isAppraised(s.roles) && !s.archived).map((s) => <option key={s.uid} value={s.uid}>{s.firstName} {s.lastName}</option>)}</select></L>
          <L label="Project manager"><select value={pmUid} onChange={(e) => setPmUid(e.target.value)} style={inp}><option value="">— Choose —</option>{staff.filter((s) => s.uid !== empUid && !s.archived).map((s) => <option key={s.uid} value={s.uid}>{s.firstName} {s.lastName}</option>)}</select></L>
          <L label="Cycle name">
            <input list="apprCycleOpts" value={cycleName} onChange={(e) => onCycle(e.target.value)} placeholder="Q4 2026" style={inp} />
            <datalist id="apprCycleOpts">{cycleOptions.map((o) => <option key={o} value={o} />)}</datalist>
          </L>
          <L label="Period being appraised">
            <input list="apprPeriodOpts" value={period} onChange={(e) => { setPeriod(e.target.value); setPeriodEdited(true); }} placeholder="July to September 2026" style={inp} />
            <datalist id="apprPeriodOpts">{periodOptions.map((o) => <option key={o} value={o} />)}</datalist>
          </L>
        </div>
        {emp && <div className="muted" style={{ fontSize: '.74rem', marginTop: '.5rem' }}>Line manager: {staff.find((s) => s.uid === emp.reportingManager) ? `${staff.find((s) => s.uid === emp.reportingManager)!.firstName} ${staff.find((s) => s.uid === emp.reportingManager)!.lastName}` : 'none set — it will go straight to HR'}</div>}

        <div style={{ marginTop: '1rem' }}>
          <L label="Upload the employee’s appraisal form (.docx) — the KPIs are read in for you">
            <input type="file" accept=".docx" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} style={{ fontSize: '.82rem' }} />
          </L>
          {parsing && <div className="muted" style={{ fontSize: '.78rem', marginTop: '.3rem' }}>Reading form…</div>}
        </div>

        <div style={{ marginTop: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '.5rem' }}>
            <div style={{ fontWeight: 800, fontSize: '.84rem' }}>Key result areas ({kpis.length})</div>
            <button onClick={addKpi} style={{ marginLeft: 'auto', background: 'var(--soft)', border: 0, borderRadius: 9, padding: '.35rem .7rem', fontWeight: 700, fontSize: '.74rem', cursor: 'pointer' }}>+ Add row</button>
          </div>
          <div style={{ display: 'grid', gap: '.5rem' }}>
            {kpis.map((r, i) => (
              <div key={i} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '.6rem' }}>
                <input value={r.kra} onChange={(e) => setKpi(i, 'kra', e.target.value)} placeholder="Key result area" style={{ ...inp, marginBottom: '.35rem', fontWeight: 700 }} />
                <textarea value={r.kpi} onChange={(e) => setKpi(i, 'kpi', e.target.value)} placeholder="Key performance indicator" rows={2} style={{ ...inp, marginBottom: '.35rem', resize: 'vertical' }} />
                <textarea value={r.target} onChange={(e) => setKpi(i, 'target', e.target.value)} placeholder="Target" rows={2} style={{ ...inp, resize: 'vertical' }} />
                <button onClick={() => removeKpi(i)} style={{ marginTop: '.3rem', background: 'none', border: 0, color: 'var(--red)', fontWeight: 700, fontSize: '.72rem', cursor: 'pointer' }}>Remove</button>
              </div>
            ))}
            {kpis.length === 0 && <div className="muted" style={{ fontSize: '.78rem' }}>Upload the form or add rows manually.</div>}
          </div>
        </div>

        {error && <div style={{ color: 'var(--red)', fontSize: '.78rem', marginTop: '.7rem' }}>{error}</div>}
        <div style={{ display: 'flex', gap: '.5rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={send} disabled={busy}>{busy ? 'Starting…' : 'Send to employee'}</Button>
        </div>
      </div>
    </div>
  );
}

function L({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><div style={{ fontSize: '.72rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: '.25rem' }}>{label}</div>{children}</div>;
}
const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(10,15,34,.5)', zIndex: 60, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', overflowY: 'auto', padding: '1rem' };
const sheet: CSSProperties = { width: 'min(760px, 100%)', background: 'var(--card)', borderRadius: 18, padding: '1.3rem', margin: 'auto' };
const inp: CSSProperties = { width: '100%', padding: '.5rem .65rem', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--soft)', fontFamily: 'inherit', fontSize: '.82rem', color: 'var(--ink)' };
