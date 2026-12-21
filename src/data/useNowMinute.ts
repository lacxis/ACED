import { useEffect, useState } from 'react';
import { nowParts } from '@/domain/time';

const read = () => Math.floor(nowParts().sod / 60);
/** The minute of the day in Lagos. Checked each second; a screen only redraws when the minute changes. */
export function useNowMinute(): number {
  const [m, setM] = useState(read);
  useEffect(() => { const t = setInterval(() => setM(read()), 1000); return () => clearInterval(t); }, []);
  return m;
}
