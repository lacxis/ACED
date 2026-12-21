import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/ui/components';

const HOUR = 60 * 60 * 1000;

/** Re-checks for a new worker when the app becomes visible again, at most once an hour. Returns a cleanup. */
export function scheduleUpdateChecks(reg: { update(): Promise<unknown> }, doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>, now: () => number = Date.now): () => void {
  let last = now();
  const onVisible = () => {
    if (doc.visibilityState !== 'visible' || now() - last < HOUR) return;
    last = now();
    void reg.update().catch(() => {});
  };
  doc.addEventListener('visibilitychange', onVisible);
  return () => doc.removeEventListener('visibilitychange', onVisible);
}

/** Registers the service worker (production builds only) and offers a reload when a new version waits. */
export function useServiceWorkerUpdate(): { ready: boolean; apply(): void } {
  const [ready, setReady] = useState(false);
  const update = useRef<((reload?: boolean) => Promise<void>) | null>(null);
  const stopChecks = useRef<() => void>(() => {});
  const { show } = useToast();

  const apply = useCallback(() => { void update.current?.(true); }, []);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    void import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      update.current = registerSW({
        onNeedRefresh: () => setReady(true),
        onRegisteredSW: (_url, reg) => { if (reg) stopChecks.current = scheduleUpdateChecks(reg, document); },
      });
    });
    return () => { cancelled = true; stopChecks.current(); };
  }, []);

  useEffect(() => {
    if (ready) show('A new version is ready.', 'info', { label: 'Reload', onClick: apply });
  }, [ready, show, apply]);

  return { ready, apply };
}
