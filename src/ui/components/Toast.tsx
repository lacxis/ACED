import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import './Toast.css';

type Tone = 'info' | 'error';
export interface ToastAction { label: string; onClick(): void }
interface ToastApi { show: (msg: string, tone?: Tone, action?: ToastAction, ms?: number) => void }

const Ctx = createContext<ToastApi>({ show: () => {} });

type Item = { id: number; msg: string; tone: Tone; action?: ToastAction };

export function ToastProvider({ children }: { children: ReactNode }) {
  // A toast with an action is "pinned": it stays until used, and comes back when a transient toast expires.
  const [transient, setTransient] = useState<Item | null>(null);
  const [pinned, setPinned] = useState<Item | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  // With `ms`, a toast with an action is not pinned: it goes after that long (an Undo that runs out).
  const show = useCallback((msg: string, tone: Tone = 'info', action?: ToastAction, ms?: number) => {
    const item = { id: Date.now() + Math.random(), msg, tone, action };
    if (action && !ms) { setPinned(item); return; }
    setTransient(item);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setTransient(null), ms ?? 4000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const toast = transient ?? pinned;
  const api = useMemo(() => ({ show }), [show]); // a toast changing must not re-render every consumer
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="ui-toast-region ui-new" aria-live="polite" aria-atomic="true">
        {toast && <div key={toast.id} className={`ui-toast ui-toast--${toast.tone}`}>{toast.msg}
          {toast.action && <button type="button" className="ui-toast-action" onClick={() => { const a = toast.action!; if (toast === transient) setTransient(null); else setPinned(null); a.onClick(); }}>{toast.action.label}</button>}
        </div>}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
