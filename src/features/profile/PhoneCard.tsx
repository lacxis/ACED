import { useState } from 'react';
import type { Employee } from '@/types';
import { cleanPhone } from '@/domain/day';
import { reasonFor } from '@/services/api';
import { callDay, useMyPhone } from '@/services/day';
import { Button, Card, useToast } from '@/ui/components';

/** Your number, for roll call. Private: colleagues never see it. */
export function PhoneCard({ me }: { me: Employee }) {
  const saved = useMyPhone(me.uid);
  const { show } = useToast();
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const now = saved ?? me.phone ?? '';
  const value = typed ?? now;
  const save = async () => {
    const phone = cleanPhone(value);
    if (phone === null) { setError('That doesn’t look like a phone number. Use digits, for example 0801 234 5678.'); return; }
    setBusy(true); setError('');
    try { await callDay({ action: 'phone.save', phone }); setTyped(null); show(phone ? 'Phone number saved.' : 'Phone number removed.'); }
    catch (e) { setError(reasonFor(e, 'Could not save it. Try again.')); } finally { setBusy(false); }
  };
  return (
    <Card as="section">
      <h2 id="phone-title">Your phone number</h2>
      <p className="prof__hint" id="phone-why">So someone can call you if there’s a roll call and you don’t answer. Only HR, admin and executives can see it.</p>
      <form className="prof__add prof__phone" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input type="tel" autoComplete="tel" maxLength={30} aria-labelledby="phone-title" aria-describedby="phone-why" aria-invalid={!!error} disabled={saved === undefined} placeholder="For example: 0801 234 5678" value={value} onChange={(e) => { setTyped(e.target.value); setError(''); }} />
        <Button type="submit" busy={busy} disabled={saved === undefined || value.trim() === now}>Save</Button>
      </form>
      {error && <p className="prof__err" role="alert">{error}</p>}
    </Card>
  );
}
