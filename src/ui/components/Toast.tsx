import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import './Toast.css';

type Tone = 'info' | 'error';
interface ToastApi { show: (msg: string, tone?: Tone) => void }

const Ctx = createContext<ToastApi>({ show: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; msg: string; tone: Tone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const show = useCallback((msg: string, tone: Tone = 'info') => {
    setToast({ id: Date.now() + Math.random(), msg, tone });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 4000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Ctx.Provider value={{ show }}>
      {children}
      <div className="ui-toast-region ui-new" aria-live="polite" aria-atomic="true">
        {toast && <div key={toast.id} className={`ui-toast ui-toast--${toast.tone}`}>{toast.msg}</div>}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
