import { useEffect, useRef } from 'react';
import type { Appraisal, AppraisalCycle, Employee } from '@/types';
import { isHR } from '@/domain/permissions';
import { fmtDay } from '@/domain/dates';
import { appraisalEditFlags, gradeForPercent, hrCoverRole, STAGE_LABEL } from '@/domain/appraisal';
import { scoreAppraisal } from '@/domain/appraisal-score';
import { scoredCount, stageStep } from '@/domain/appraisal-view';
import { Button, Card } from '@/ui/components';
import { StageDial } from './StageDial';
import { Scoring } from './Scoring';
import { ResultReply, SecondReply, TalkCard, type Names } from './ReplySteps';
import { ExtendOnce, HrSignOff, RecordTalk, SendBack } from './ManagerSteps';
import { AttendanceEvidence, Comments, GradeTrend, NextGoals, WorthDiscussing } from './Insights';
import { ThanksBeside, WinsBeside } from './Beside';
import './Appraisals.css';

/* One appraisal, as the person looking at it should see it now (approved mockup, phase 5). */
export function AppraisalView({ a, me, staff, cycle, history, onClose }: {
  a: Appraisal; me: Employee; staff: Employee[]; cycle?: AppraisalCycle; history: Appraisal[]; onClose: () => void;
}) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); }, [a.uid, a.id]);
  const person = (uid?: string) => staff.find((s) => s.uid === uid);
  const first = (uid?: string, fallback = 'someone') => person(uid)?.firstName || fallback;
  const emp = person(a.uid);
  const own = me.uid === a.uid;
  const appraiseeIsHr = !!emp?.roles?.hr;
  const actor = { uid: me.uid, isHr: isHR(me.roles), isExecutive: !!me.roles.executive };
  const f = appraisalEditFlags(a, actor, appraiseeIsHr);
  const isActive = (uid?: string) => staff.some((s) => s.uid === uid && !s.archived);
  const cover = hrCoverRole(a, actor, isActive);
  const talkCover = a.stage === 'talk' && actor.isHr && !own && !isActive(a.lineManagerUid);
  const formula = cycle?.formula ?? null;
  const names: Names = { first: own ? 'You' : first(a.uid), manager: first(a.lineManagerUid, 'your line manager'), hr: first(a.hrUid, 'HR') };
  const empFirst = first(a.uid);
  const calc = scoreAppraisal(a, formula);
  const step = stageStep(a.stage);
  const due = ['acknowledge', 'talk', 'reply'].includes(a.stage) ? a.dueBy : cycle?.due?.[a.stage as keyof AppraisalCycle['due']];
  const dueText = due ? fmtDay(due) : '';
  const back = [...(a.history ?? [])].reverse().find((h) => h.kind === 'sendBack' && h.to === a.stage);

  const rater = f.employee ? 'staff' : f.pm || cover === 'pm' ? 'pm' : f.manager || cover === 'manager' ? 'manager' : null;
  const nextAfter = rater === 'staff' ? (a.pmUid ? first(a.pmUid) : a.lineManagerUid ? first(a.lineManagerUid) : 'HR') : rater === 'pm' ? (a.lineManagerUid ? first(a.lineManagerUid) : 'HR') : `${empFirst} for a reply`;
  const backTo = rater === 'pm' ? empFirst : rater === 'manager' ? (a.pmUid ? first(a.pmUid) : empFirst) : undefined;

  const dial = rater === 'staff'
    ? (() => { const c = scoredCount(a, 'staff'); return <StageDial step={0} big={<>{c.done}<span className="apr-dial__of">/{c.total}</span></>} text="scored so far" />; })()
    : a.stage === 'complete' && typeof a.finalScore === 'number' ? <StageDial step={5} big={gradeForPercent(a.finalScore)} text={`${a.finalScore}%, final`} />
    : step >= 3 && calc && (own || !rater) ? <StageDial step={step} big={calc.grade} text={`${calc.percent}%, ${calc.provisional ? 'provisional' : 'HR’s formula'}`} />
    : <StageDial step={step} big={<>{step}<span className="apr-dial__of">/5</span></>} text="stages finished" />;

  let body: React.ReactNode;
  if (rater) {
    body = <Scoring a={a} rater={rater} formula={formula} names={{ staff: empFirst, pm: first(a.pmUid), manager: names.manager }} nextName={nextAfter} backTo={backTo} onDone={onClose} />;
  } else if (own && a.stage === 'acknowledge') {
    body = <><p className="apr-centre"><small>Not final until HR signs it off.</small></p><Comments a={a} manager={names.manager} /><WorthDiscussing a={a} you="You" them={names.manager} /><NextGoals a={a} />{a.talk && <TalkCard a={a} names={names} forHr={false} />}<WeightsChanged a={a} you /><ResultReply a={a} names={names} onDone={onClose} /></>;
  } else if (own && a.stage === 'talk') {
    body = <Card><h3>Talk with {names.manager}</h3><p className="apr-quote">{names.manager} has until {dueText} to meet or call you, then records the outcome here.</p></Card>;
  } else if (own && a.stage === 'reply') {
    body = <><TalkCard a={a} names={names} forHr={false} /><SecondReply a={a} names={names} onDone={onClose} /></>;
  } else if ((f.talk && !own) || talkCover) {
    body = <RecordTalk a={a} names={{ ...names, first: empFirst }} onDone={onClose} />;
  } else if (f.hr) {
    const n = { ...names, first: empFirst };
    body = (
      <div className="apr__two">
        <div className="apr__stack"><TalkCard a={a} names={n} forHr /><WorthDiscussing a={a} you={empFirst} them={names.manager} /><Card><h3>Attendance this quarter</h3><AttendanceEvidence uid={a.uid} cycleName={a.cycleName} /></Card></div>
        <div className="apr__stack"><WeightsChanged a={a} /><HrSignOff a={a} formula={formula} names={n} onDone={onClose} /><SendBack a={a} to={names.manager} mode="manager" onDone={onClose} />{a.talk?.missed && <SendBack a={a} to={names.manager} mode="talk" onDone={onClose} />}<Comments a={a} manager={names.manager} /></div>
      </div>
    );
  } else if (a.stage === 'complete') {
    body = <><Comments a={a} manager={names.manager} /><NextGoals a={a} />{a.hrSignOff && <Card><h3>From HR</h3><p className="apr-quote">{a.hrSignOff}</p></Card>}{a.disagreeReason && <Card><h3>HR’s decision</h3><p className="apr-quote">{a.disagreeReason}</p></Card>}</>;
  } else {
    const before = !own && ((a.pmUid === me.uid && step < 1) || (a.lineManagerUid === me.uid && step < 2));
    body = <>
      <Card><h3>{before ? 'Not your turn yet' : own ? `With ${STAGE_LABEL[a.stage].replace(/^With /, '')} now` : 'You’ve submitted'}</h3>
        <p className="apr-quote">{before ? `${empFirst}’s appraisal is ${STAGE_LABEL[a.stage].toLowerCase()}. You’ll be told when it reaches you.` : own ? `${dueText ? `Due ${dueText}. ` : ''}Your scores are locked. You’ll see your result and can reply before HR signs it off.` : `It’s ${STAGE_LABEL[a.stage].toLowerCase()} now.`}</p></Card>
      {(a.response || a.talk) && <TalkCard a={a} names={own ? names : { ...names, first: empFirst }} forHr={!own} />}
    </>;
  }

  return (
    <div className="apr ui-new apr-view">
      <div className="apr__acts apr-view__back"><Button variant="ghost" onClick={onClose}>← All appraisals</Button></div>
      <header className="apr__row apr-view__head">
        <span className="apr-av" aria-hidden="true">{`${emp?.firstName?.[0] ?? ''}${emp?.lastName?.[0] ?? ''}`}</span>
        <div><h2 ref={head} tabIndex={-1}>{own ? 'Your appraisal' : `${empFirst}’s appraisal`}</h2><small>{a.cycleName}{a.period ? `, ${a.period}` : ''}</small></div>
      </header>
      {dial}
      {dueText && a.stage !== 'complete' && !rater && <p className="apr-centre"><b>{own && (a.stage === 'acknowledge' || a.stage === 'reply') ? 'Waiting for your reply' : own && a.stage === 'talk' ? `Talk with ${names.manager}` : STAGE_LABEL[a.stage]}</b><br /><small>Due {dueText}</small></p>}
      {rater && dueText && <p className="apr-centre"><small>Due {dueText}</small></p>}
      {back && (rater || f.talk) && <div className="apr-note" role="note"><b>{first(back.by, 'Someone')} sent this back</b><br />{back.note}</div>}
      {body}
      {rater === 'staff' && <WinsBeside uid={a.uid} />}
      {(own || rater === 'manager' || f.hr || a.lineManagerUid === me.uid) && <ThanksBeside uid={a.uid} first={own ? 'You' : empFirst} />}
      {actor.isHr && !own && ['acknowledge', 'talk', 'reply'].includes(a.stage) && <ExtendOnce a={a} />}
      {(own || a.lineManagerUid === me.uid || actor.isHr || actor.isExecutive) && <GradeTrend list={history} first={empFirst} manager={first(a.lineManagerUid, 'their line manager')} />}
      {a.stage === 'complete' && <div className="apr__acts no-print"><Button variant="ghost" onClick={() => window.print()}>Print or save as PDF</Button></div>}
    </div>
  );
}

/** When HR's weights changed the grade after the employee had replied: what changed, for them and for HR. */
function WeightsChanged({ a, you = false }: { a: Appraisal; you?: boolean }) {
  const ev = [...(a.history ?? [])].reverse().find((e) => e.kind === 'formula');
  if (!ev) return null;
  const was = ev.cleared?.response?.answer;
  return (
    <p className="apr-note" role="note">
      {`HR applied the company’s scoring weights on ${fmtDay(ev.at)}: ${ev.note}.${you ? ` You ${was === 'agree' ? 'agreed' : 'replied'} before; please reply to the new result.` : ''}`}
    </p>
  );
}
