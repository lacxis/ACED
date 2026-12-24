import { useEffect, useState } from 'react';
import { businessDate } from '@/domain/time';

/** Today's business date, kept right in an app left open past midnight or woken from the background. */
export function useToday(): string {
  const [today, setToday] = useState(() => businessDate());
  useEffect(() => {
    const check = () => setToday(businessDate());
    const t = setInterval(check, 15_000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check); };
  }, []);
  return today;
}
