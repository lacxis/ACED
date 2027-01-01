import { useState } from 'react';
import { reasonFor } from '@/services/api';
import { nudgePeople } from '@/services/db';
import { Button, useToast } from '@/ui/components';

/** One reminder to people who aren't in yet. The server allows one a person a day and logs it. */
export function useNudge() {
  const { show } = useToast();
  const [done, setDone] = useState<string[]>([]); const [busy, setBusy] = useState('');
  const go = async (people: { uid: string; name: string }[]): Promise<void> => {
    const one = people.length === 1 ? people[0].name : '';
    setBusy(people.map((p) => p.uid).join());
    try {
      const r = await nudgePeople(people.map((p) => p.uid));
      setDone((d) => [...d, ...r.nudged, ...r.already]);
      show(one ? (r.nudged.length ? `Nudge sent to ${one}: “You’re not clocked in yet.”` : r.already.length ? `${one} was already nudged today.` : `${one} is in, on leave, or has said they’re running late. No nudge sent.`)
        : `${r.nudged.length} nudged.${r.already.length ? ` ${r.already.length} already were today.` : ''}${r.skipped.length ? ` ${r.skipped.length} left out: in now, on leave or running late.` : ''}`);
    } catch (e) { show(reasonFor(e, 'The nudge didn’t send. Try again.'), 'error'); } finally { setBusy(''); }
  };
  return { done, busy, go };
}

export function NudgeButton({ uid, name, nudge }: { uid: string; name: string; nudge: ReturnType<typeof useNudge> }) {
  if (nudge.done.includes(uid)) return <span className="ui-nudged">Nudged</span>;
  return <Button variant="ghost" busy={nudge.busy === uid} onClick={() => void nudge.go([{ uid, name }])}>Nudge<span className="ui-sr"> {name}</span></Button>;
}
