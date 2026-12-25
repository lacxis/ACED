import { useMemo, useState, type CSSProperties } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Button as OldButton, Modal } from '@/components/ui';
import { Button, EmptyState, ListRow, LoadingState, Tabs } from '@/ui/components';
import { StageBoard } from './StageBoard';
import { ManagerScores } from './ManagerScores';
import { QuarterTab } from './QuarterTab';
import { FormulaTab } from './FormulaTab';
import { myReports, isAppraised, seesPrivate, isHR } from '@/domain/permissions';
import { businessDate } from '@/domain/time';
import { qualitativeTemplate, STAGE_LABEL, canActOnAppraisalNow, hrCoverRole } from '@/domain/appraisal';
import * as api from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import {
  useStaff, useMyAppraisals, useAllAppraisals, useManagerAppraisals, usePmAppraisals, useAppraisalCycles,
} from '@/services/hooks';
import { useToast } from '@/context/ToastContext';
import { AppraisalView } from './AppraisalView';
import { carriedGoals } from '@/domain/appraisal-view';
import { dueOf, dueText, stepOf, STEPS } from './rowDue';
import { useToday } from '@/data/useToday';
import './Appraisals.css';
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
  const cycles = useAppraisalCycles();
  const canStartAppraisals = user ? isHR(user.roles) : false; // HR only
  const companyWide = user ? seesPrivate(user.roles) : false; // HR or executive (admin never reads appraisals)
  const reportUids = useMemo(() => (user && !companyWide ? myReports(user.uid, staff).map((s) => s.uid) : []), [user, companyWide, staff]);

  const my = useMyAppraisals(user?.uid ?? '');
  // Private-data roles (HR/exec) read the whole collection; everyone else only
  // their own PM assignments and their direct reports.
  const all = useAllAppraisals(companyWide);
  const pmItems = usePmAppraisals(user?.uid ?? '', !!user && !companyWide);
  const mgrItems = useManagerAppraisals(reportUids);

  const [openKey, setOpenKey] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [preset, setPreset] = useState<{ uid: string; cycleName: string } | undefined>();
  const [tab, setTab] = useState('mine');
  const [quarter, setQuarter] = useState('');
  if (!user) return null;

  const nameOf = (uid: string) => { const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : 'Someone who left'; };
  const appraiseeIsHr = (a: Appraisal) => { const s = staff.find((x) => x.uid === a.uid); return !!s?.roles?.hr; };

  // Pool of appraisals this person can see, de-duplicated.
  const seen = new Set<string>();
  const pool = (companyWide ? all.appraisals : [...pmItems, ...mgrItems]).filter((a) => {
    const k = `${a.uid}/${a.id}`; if (seen.has(k)) return false; seen.add(k); return true;
  });
  const key = (a: Appraisal) => `${a.uid}/${a.id}`;
  const open = openKey ? [...my.appraisals, ...pool].find((a) => key(a) === openKey) ?? null : null;

  // Can I act on this appraisal at its current stage? One gate (pure, tested), so a
  // multi-role person is only ever offered the stage that is actually theirs now.
  const actor = { uid: user.uid, isHr: isHR(user.roles), isExecutive: !!user.roles.executive };
  const isActive = (uid?: string) => staff.some((s) => s.uid === uid && !s.archived);
  const talkCover = (a: Appraisal) => a.stage === 'talk' && actor.isHr && a.uid !== user.uid && !isActive(a.lineManagerUid);
  const toScore = pool.filter((a) => a.uid !== user.uid && (canActOnAppraisalNow(a, actor, appraiseeIsHr(a)) || hrCoverRole(a, actor, isActive) !== null || talkCover(a)));

  if (open) {
    const history = (open.uid === user.uid ? my.appraisals : pool).filter((x) => x.uid === open.uid);
    return <AppraisalView a={open} me={user} staff={staff} cycle={cycles?.[open.id]} history={history} onClose={() => setOpenKey(null)} />;
  }

  const ctaFor = (a: Appraisal) => (a.stage === 'hr' ? 'Sign off' : a.stage === 'talk' ? 'Record the talk' : 'Score');
  const myCta = (a: Appraisal) => (a.stage === 'employee' ? 'Fill in' : a.stage === 'acknowledge' || a.stage === 'reply' ? 'Reply' : 'View');

  const hrDesk = actor.isHr;
  const tabs = hrDesk ? [{ id: 'mine', label: 'Appraisals' }, { id: 'board', label: 'Stage board' }, { id: 'sign', label: 'Sign-off' }, { id: 'fair', label: 'Managers' }, { id: 'rule', label: 'Scoring formula' }, { id: 'quarters', label: 'Quarters' }] : [];
  const ids = [...new Set([...all.appraisals].sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1)).map((x) => x.id))];
  const qid = ids.includes(quarter) ? quarter : ids[0] ?? '';
  const inQuarter = all.appraisals.filter((x) => x.id === qid);
  const sample = [...all.appraisals].filter((x) => x.stage === 'complete').sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1))[0];
  const signable = toScore.filter((x) => x.stage === 'hr');
  const quarterPick = ids.length > 1 ? (
    <label className="apr-field apr-qpick">Quarter<select value={qid} onChange={(e) => setQuarter(e.target.value)}>{ids.map((i) => <option key={i} value={i}>{cycles?.[i]?.name ?? all.appraisals.find((x) => x.id === i)?.cycleName ?? i}</option>)}</select></label>
  ) : null;

  const head = (
    <header className="apr__top">
      <div><h1 className="apr-h1">Appraisals</h1><p>Quarterly performance review.</p></div>
      {canStartAppraisals && <Button onClick={() => setAssigning(true)}>Start an appraisal</Button>}
    </header>
  );
  if (hrDesk && tab !== 'mine') {
    return (
      <div className="apr ui-new">
        {head}
        <div className="apr-tabs"><Tabs tabs={tabs} value={tab} onChange={setTab} /></div>
        <div role="tabpanel" aria-labelledby={`tab-${tab}`} className="apr-panel">
          {tab === 'board' && <>{quarterPick}<StageBoard list={inQuarter} staff={staff} cycle={cycles?.[qid]} onOpen={(x) => setOpenKey(key(x))} onSignOff={() => setTab('sign')} /></>}
          {tab === 'sign' && <Section title={`${signable.length} waiting for sign-off`}>{signable.length ? signable.map((x) => <Row key={key(x)} a={x} who={nameOf(x.uid)} onOpen={() => setOpenKey(key(x))} cta="Sign off" />) : <EmptyState title="Nothing to sign off" hint="Appraisals arrive here once the employee has replied." />}</Section>}
          {tab === 'fair' && <>{quarterPick}<ManagerScores list={inQuarter} staff={staff} /></>}
          {tab === 'rule' && <FormulaTab sample={sample ? { name: staff.find((p) => p.uid === sample.uid)?.firstName ?? 'a past appraisal', appraisal: sample } : undefined} />}
          {tab === 'quarters' && <QuarterTab cycles={cycles ?? {}} list={all.appraisals} staff={staff} onAddForm={(uid, cycleName) => { setPreset({ uid, cycleName }); setAssigning(true); }} />}
        </div>
        {assigning && <AssignPanel me={user} staff={staff} history={all.appraisals} preset={preset} onClose={() => { setAssigning(false); setPreset(undefined); }} />}
      </div>
    );
  }

  return (
    <div className="apr ui-new">
      {head}
      {hrDesk && <div className="apr-tabs"><Tabs tabs={tabs} value={tab} onChange={setTab} /></div>}

      {toScore.length > 0 && (
        <Section title="Waiting for you">
          {toScore.map((a) => <Row key={key(a)} a={a} who={nameOf(a.uid)} onOpen={() => setOpenKey(key(a))} cta={ctaFor(a)} />)}
        </Section>
      )}

      <Section title="My appraisals">
        {my.loading ? <LoadingState label="Loading your appraisals…" />
          : my.appraisals.length === 0 ? <EmptyState title="No appraisals yet" hint="When HR starts your quarterly review, it will appear here for you to fill in." />
          : my.appraisals.map((a) => <Row key={a.id} a={a} who="You" onOpen={() => setOpenKey(key(a))} cta={myCta(a)} />)}
      </Section>

      {companyWide && (
        <Section title="All appraisals">
          {all.loading ? <LoadingState label="Loading appraisals…" />
            : all.appraisals.length === 0 ? <EmptyState title="No appraisals started" hint="Use “Start an appraisal” to upload a form and send it to an employee." />
            : all.appraisals.map((a) => <Row key={key(a)} a={a} who={nameOf(a.uid)} onOpen={() => setOpenKey(key(a))} cta="Open" />)}
        </Section>
      )}
      {!companyWide && pool.some((a) => !toScore.includes(a)) && (
        <Section title="Your team’s appraisals">
          {pool.filter((a) => !toScore.includes(a) && a.uid !== user.uid).map((a) => <Row key={key(a)} a={a} who={nameOf(a.uid)} onOpen={() => setOpenKey(key(a))} cta="View" />)}
        </Section>
      )}

      {assigning && <AssignPanel me={user} staff={staff} history={all.appraisals} onClose={() => setAssigning(false)} />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="apr-list"><h2>{title}</h2><div className="apr-list__rows">{children}</div></section>;
}

function Row({ a, who, onOpen, cta }: { a: Appraisal; who: string; onOpen: () => void; cta: string }) {
  const cycles = useAppraisalCycles();
  const today = useToday();
  const left = dueText(dueOf(a, cycles?.[a.id]), today);
  const at = stepOf(a.stage);
  const meta = (
    <>
      {STAGE_LABEL[a.stage]}{left ? <> · <b className={left.endsWith('late') ? 'apr-late' : undefined}>{left}</b></> : a.period ? ` · ${a.period}` : ''}
      <span className="apr-steps" aria-label={a.stage === 'complete' ? 'All steps done' : `Step ${at + 1} of ${STEPS.length}: ${STEPS[at]}`}>
        {STEPS.map((s, n) => <i key={s} className={n < at ? 'is-done' : n === at ? 'is-now' : ''} />)}
      </span>
    </>
  );
  return (
    <ListRow title={`${who}, ${a.cycleName}`} meta={meta} onClick={onOpen}
      trailing={<span className="apr-cta">{cta}<span className="apr-sr">: {who}, {a.cycleName}</span></span>} />
  );
}

function AssignPanel({ me, staff, history, preset, onClose }: { me: Employee; staff: Employee[]; history: Appraisal[]; preset?: { uid: string; cycleName: string }; onClose: () => void }) {
  const toast = useToast();
  const [empUid, setEmpUid] = useState(preset?.uid ?? '');
  const [cycleName, setCycleName] = useState(preset?.cycleName ?? '');
  const [period, setPeriod] = useState(() => { const m = preset?.cycleName.match(/^Q([1-4])\s+(\d{4})$/i); return m ? `${QUARTERS[+m[1] - 1].range} ${m[2]}` : ''; });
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
      const { parseAppraisalDocx } = await import('@/services/docx');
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
      notifyApprovers('appraisal', emp.uid, a.id);
      toast(`Appraisal sent to ${emp.firstName}`);
      onClose();
    } catch { setError('Could not start the appraisal. Ensure the rules are published and try again.'); setBusy(false); }
  }

  return (
    <Modal onClose={onClose} width={760}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1rem', paddingRight: '2rem' }}>
          <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>Start an appraisal</div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '.6rem' }}>
          <L label="Employee"><select value={empUid} onChange={(e) => { const u = e.target.value; setEmpUid(u); const g = carriedGoals(history, u); if (g.length && !kpis.some((r) => r.kra || r.kpi || r.target)) setKpis(g.map((x) => ({ ...x }))); }} style={inp}><option value="">— Choose —</option>{staff.filter((s) => isAppraised(s.roles) && !s.archived).map((s) => <option key={s.uid} value={s.uid}>{s.firstName} {s.lastName}</option>)}</select></L>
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
          <OldButton variant="ghost" onClick={onClose}>Cancel</OldButton>
          <OldButton onClick={send} disabled={busy}>{busy ? 'Starting…' : 'Send to employee'}</OldButton>
        </div>
    </Modal>
  );
}

function L({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><div style={{ fontSize: '.72rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: '.25rem' }}>{label}</div>{children}</div>;
}
const inp: CSSProperties = { width: '100%', padding: '.5rem .65rem', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--soft)', fontFamily: 'inherit', fontSize: '.82rem', color: 'var(--ink)' };
