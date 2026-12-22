import type { Appraisal, Employee } from '@/types';
import { managerSpread } from '@/domain/appraisal-view';
import { Card, EmptyState } from '@/ui/components';

/* "How each manager scores": each dot is one person's average score from their line manager, on the
   1 to 5 line, with the company average dashed. A conversation starter; nothing changes automatically. */
const x = (v: number) => `${Math.max(0, Math.min(100, ((v - 1) / 4) * 100))}%`;

export function ManagerScores({ list, staff }: { list: Appraisal[]; staff: Employee[] }) {
  const { company, managers } = managerSpread(list);
  const name = (uid: string) => { const s = staff.find((p) => p.uid === uid); return s ? `${s.firstName} ${s.lastName}` : 'Someone who left'; };
  if (company === null) return <EmptyState title="No line manager scores yet" hint="This fills in as line managers score their teams." />;
  return (
    <div className="apr__stack">
      <div><h2>How each manager scores</h2><small>Each dot is one person’s average score from their line manager. Company average {company.toFixed(1)}.</small></div>
      <Card>
        <ul className="apr-fair">
          {managers.map((m) => (
            <li key={m.uid}>
              <div><b>{name(m.uid)}</b><br /><small>{m.scores.length} scored</small></div>
              <div className="apr-strip" role="img" aria-label={`${name(m.uid)}: average ${m.average.toFixed(1)} from ${m.scores.length} people`}>
                <span className="apr-strip__co" style={{ left: x(company) }} />
                {m.scores.map((v, i) => <i key={i} style={{ left: x(v), top: `${21 + ((i % 3) - 1) * 9}px` }} />)}
                {m.vsCompany !== null && <u style={{ left: x(m.average) }} />}
              </div>
              <div>{m.vsCompany === null ? <small>Too few to compare yet</small> : <>
                <b>{m.average.toFixed(1)} average</b><br />
                <small className={Math.abs(m.vsCompany) >= 0.5 ? 'apr__warn' : ''}>{Math.abs(m.vsCompany) < 0.1 ? 'Same as the company' : `${Math.abs(m.vsCompany).toFixed(1)} ${m.vsCompany > 0 ? 'above' : 'below'} the company`}</small><br />
                <small>{m.spread.toFixed(1)} between highest and lowest</small></>}
              </div>
            </li>
          ))}
          <li aria-hidden="true"><span /><div className="apr-axis"><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span></div><small>Dashed line: company average</small></li>
        </ul>
      </Card>
      <p><small>Use this to start a conversation. It never changes anyone’s score.</small></p>
    </div>
  );
}
