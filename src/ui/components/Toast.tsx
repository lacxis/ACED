import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import './Toast.css';

type Tone = 'info' | 'error';
export interface ToastAction { label: string; onClick(): void }
interface ToastApi { show: (msg: string, tone?: Tone, action?: ToastAction) => void }

const Ctx = createContext<ToastApi>({ show: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; msg: string; tone: Tone; action?: ToastAction } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const show = useCallback((msg: string, tone: Tone = 'info', action?: ToastAction) => {
    setToast({ id: Date.now() + Math.random(), msg, tone, action });
    clearTimeout(timer.current);
    // A toast with an action stays until it is used or replaced, so it cannot vanish before it is read.
    if (!action) timer.current = setTimeout(() => setToast(null), 4000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Ctx.Provider value={{ show }}>
      {children}
      <div className="ui-toast-region ui-new" aria-live="polite" aria-atomic="true">
        {toast && <div key={toast.id} className={`ui-toast ui-toast--${toast.tone}`}>{toast.msg}
          {toast.action && <button type="button" className="ui-toast-action" onClick={toast.action.onClick}>{toast.action.label}</button>}
        </div>}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
