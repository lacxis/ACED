import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/ui/components';

/** Registers the service worker (production builds only) and offers a reload when a new version waits. */
export function useServiceWorkerUpdate(): { ready: boolean; apply(): void } {
  const [ready, setReady] = useState(false);
  const update = useRef<((reload?: boolean) => Promise<void>) | null>(null);
  const { show } = useToast();

  const apply = useCallback(() => { void update.current?.(true); }, []);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    void import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      update.current = registerSW({ onNeedRefresh: () => setReady(true) });
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (ready) show('A new version is ready.', 'info', { label: 'Reload', onClick: apply });
  }, [ready, show, apply]);

  return { ready, apply };
}
