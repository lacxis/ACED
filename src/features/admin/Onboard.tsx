import type { Employee } from '@/types';
import { ONBOARDING } from '@/domain/people';
import { reasonFor } from '@/services/api';
import { callPeople, useOnboarding } from '@/services/people';
import { Button, useToast } from '@/ui/components';

/** A new starter's first-week steps, ticked by HR or admin. The person sees them on Today. */
export function Onboard({ p }: { p: Employee }) {
  const onb = useOnboarding(p.uid);
  const { show } = useToast();
  const call = (input: Parameters<typeof callPeople>[0], ok?: string) =>
    callPeople(input).then(() => ok && show(ok)).catch((e) => show(reasonFor(e, 'Could not save it. Try again.'), 'error'));
  if (onb === undefined || p.archived) return null;
  if (!onb) {
    return (
      <div className="adm__onb">
        <b>First week</b>
        <p className="adm__muted">For someone new: six steps {p.firstName} sees on Today, and you tick off together.</p>
        <Button variant="ghost" onClick={() => void call({ action: 'onboarding.start', uid: p.uid }, 'Checklist started.')}>Start the first-week checklist</Button>
      </div>
    );
  }
  const done = ONBOARDING.filter((o) => onb.done?.[o.id]).length;
  return (
    <fieldset className="adm__onb">
      <legend>First week, {done} of {ONBOARDING.length} done</legend>
      {ONBOARDING.map((o) => (
        <label key={o.id} className="adm__opt"><input type="checkbox" checked={!!onb.done?.[o.id]} onChange={(e) => void call({ action: 'onboarding.tick', uid: p.uid, item: o.id, done: e.target.checked })} /><span><b>{o.label}</b></span></label>
      ))}
      <button type="button" className="adm__link" onClick={() => void call({ action: 'onboarding.close', uid: p.uid }, done === ONBOARDING.length ? `${p.firstName} is all set.` : 'Checklist removed.')}>
        {done === ONBOARDING.length ? 'All done: remove it from Today' : 'Remove the checklist'}
      </button>
    </fieldset>
  );
}
