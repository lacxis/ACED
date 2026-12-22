import type { Appraisal } from '@/types';
import { ScoreItem } from './ScoreItem';
import { AttendanceEvidence } from './Insights';

export type Rater = 'staff' | 'pm' | 'manager';
export interface SheetNames { staff: string; pm?: string }

/* The form for one rater, as collapsible sections with "N left" on each. The project manager
   scores key results only. The line manager sees the employee's and project manager's scores
   under each scale, the gap where it's 2 or more, and attendance on the punctuality item. */
export function ScoreSheet({ a, rater, editable, names, onKpi, onQual }: {
  a: Appraisal; rater: Rater; editable: boolean; names: SheetNames;
  onKpi: (i: number, v: number) => void; onQual: (si: number, ii: number, v: number) => void;
}) {
  const mgr = rater === 'manager';
  const othersK = (r: Appraisal['kpis'][number]) => rater === 'staff' ? [] : [{ name: names.staff, v: r.staff }, ...(mgr && a.pmUid && names.pm ? [{ name: names.pm, v: r.pm }] : [])];
  const left = (vals: (number | undefined)[]) => vals.filter((v) => typeof v !== 'number').length;
  const Summary = ({ title, n }: { title: string; n: number }) => (
    <summary><span className="apr__sp">{title}</span>{editable && <span className={`apr-chip ${n ? 'apr-chip--warn' : 'apr-chip--good'}`}>{n ? `${n} left` : 'All scored'}</span>}</summary>
  );
  return (
    <div className="apr-secs">
      <details className="apr-sec" open>
        <Summary title="Key results" n={left(a.kpis.map((r) => r[rater]))} />
        {a.kpis.map((r, i) => (
          <ScoreItem key={i} title={<><b>{r.kra}.</b> {r.kpi}</>} target={r.target} value={r[rater]} editable={editable}
            onChange={(v) => onKpi(i, v)} others={othersK(r)} gap={mgr && typeof r.staff === 'number' && typeof r.manager === 'number' ? Math.abs(r.staff - r.manager) : undefined} />
        ))}
      </details>
      {rater !== 'pm' && a.qualitative.map((s, si) => {
        const key = rater === 'staff' ? 'staff' : 'manager';
        return (
          <details key={s.key} className="apr-sec">
            <Summary title={s.title} n={left(s.items.map((it) => it[key]))} />
            {s.items.map((it, ii) => (
              <ScoreItem key={ii} title={it.item} value={it[key]} editable={editable} onChange={(v) => onQual(si, ii, v)}
                others={mgr ? [{ name: names.staff, v: it.staff }] : []}
                gap={mgr && typeof it.staff === 'number' && typeof it.manager === 'number' ? Math.abs(it.staff - it.manager) : undefined}>
                {mgr && s.key === 'discipline' && ii === 0 && <AttendanceEvidence uid={a.uid} cycleName={a.cycleName} />}
              </ScoreItem>
            ))}
          </details>
        );
      })}
    </div>
  );
}
