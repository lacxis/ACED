import type { Appraisal } from '@/types';
import { businessDate } from '@/domain/time';
import { fmtDay } from '@/domain/dates';
import { groupTally } from '@/domain/register';
import { gapsWorthDiscussing } from '@/domain/appraisal-flow';
import { gradeByQuarter, quarterRange, refLabel } from '@/domain/appraisal-view';
import { useLeavesFor, useRangeRecords, useSettings } from '@/services/hooks';
import { Card } from '@/ui/components';

const scoreAt = (a: Appraisal, ref: string) => {
  const [kind, x, y] = ref.split(':');
  return kind === 'kpi' ? a.kpis[Number(x)] : a.qualitative.find((s) => s.key === x)?.items[Number(y)];
};

/** Where the employee and the line manager are two or more apart, drawn on the 0 to 5 line. */
export function WorthDiscussing({ a, you, them }: { a: Appraisal; you: string; them: string }) {
  const refs = gapsWorthDiscussing(a);
  return (
    <Card>
      <h3>Worth discussing</h3>
      <small>Where {you === 'You' ? 'you' : you} and {them} are two or more apart</small>
      {refs.length ? (
        <ul className="apr-gaps">
          {refs.map((r) => {
            const o = scoreAt(a, r)!, s = o.staff!, m = o.manager!;
            return (
              <li key={r}>
                <span>{refLabel(a, r)}</span>
                <div className="apr-rail" aria-hidden="true">
                  <s style={{ left: `${Math.min(s, m) * 20}%`, width: `${Math.abs(s - m) * 20}%` }} />
                  <i style={{ left: `${s * 20}%` }}>{s}</i><i className="is-m" style={{ left: `${m * 20}%` }}>{m}</i>
                </div>
                <small>{you} {s}, {them} {m}</small>
              </li>
            );
          })}
        </ul>
      ) : <p className="apr-quote">Nothing. The scores are close throughout.</p>}
    </Card>
  );
}

/** The person's grade over their last four quarters. Seen by them, their line manager, HR and executives. */
export function GradeTrend({ list, first, manager }: { list: Appraisal[]; first: string; manager: string }) {
  const rows = gradeByQuarter(list);
  if (!rows.some((r) => r.final)) return null; // nothing to compare with until a quarter is finished
  return (
    <Card>
      <h3>Grade by quarter</h3>
      <ol className="apr-trend" aria-label="Grade by quarter">
        {rows.map((r) => (
          <li key={r.id} className={r.final ? '' : 'is-open'}>
            <b>{r.grade ?? '–'}</b><span>{r.percent != null ? `${r.percent}%` : 'open'}</span>
            <i style={{ height: `${r.percent != null ? Math.max(8, r.percent * 0.85) : 26}px` }} aria-hidden="true" />
            <span>{r.label}</span>
          </li>
        ))}
      </ol>
      <small>Seen by {first}, {manager}, HR and executives.</small>
    </Card>
  );
}

/** The quarter's attendance, beside the punctuality item. For information only: it never changes a score. */
export function AttendanceEvidence({ uid, cycleName }: { uid: string; cycleName: string }) {
  const today = businessDate();
  const range = quarterRange(cycleName, today);
  const settings = useSettings();
  const uids = range ? [uid] : [];
  const recs = useRangeRecords(uids, range?.from ?? today, range?.to ?? today);
  const { leaves, loading } = useLeavesFor(uids);
  if (!range) return null;
  if (recs.loading || loading) return <div className="apr-ev"><small>Loading attendance…</small></div>;
  if (recs.failed) return <div className="apr-ev"><small>Attendance couldn’t load just now.</small></div>;
  const t = groupTally([uid], recs.data, leaves, settings, range.from, range.to, today);
  const onTime = t.worked - t.late;
  return (
    <div className="apr-ev">
      <div><b>{t.due ? `${Math.round((onTime / t.due) * 100)}%` : '–'}</b><span>on time</span></div>
      <div><b>{t.late}</b><span>late days</span></div>
      <div><b>{t.absent}</b><span>unexplained absences</span></div>
      <small>{onTime} of {t.due} days, {fmtDay(range.from, { day: 'numeric', month: 'short' })} to {fmtDay(range.to, { day: 'numeric', month: 'short' })}. For information only: it doesn’t change the score.</small>
    </div>
  );
}

export function Comments({ a, manager }: { a: Appraisal; manager: string }) {
  const good = (a.strengths ?? []).filter(Boolean), work = (a.improvements ?? []).filter(Boolean);
  if (!good.length && !work.length && !a.lineManagerRecommendation) return null;
  return (
    <Card>
      <h3>From {manager}</h3>
      {good.map((t, i) => <p key={`g${i}`} className="apr-quote"><b>Going well.</b> {t}</p>)}
      {work.map((t, i) => <p key={`w${i}`} className="apr-quote"><b>To work on.</b> {t}</p>)}
      {a.lineManagerRecommendation && <p className="apr-quote">{a.lineManagerRecommendation}</p>}
    </Card>
  );
}

export function NextGoals({ a }: { a: Appraisal }) {
  const g = (a.nextGoals ?? []).filter((x) => x.kra.trim());
  if (!g.length) return null;
  return (
    <Card>
      <h3>Goals for next quarter</h3>
      {g.map((x, i) => <p key={i} className="apr-quote"><b>{x.kra}</b>{x.target ? `. Target: ${x.target}` : ''}</p>)}
      <small>These fill in next quarter’s key results.</small>
    </Card>
  );
}
