import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';

type Tone = 'success' | 'error' | 'info';

interface ToastItem { id: number; message: string; tone: Tone }

interface ToastApi {
  push: (message: string, tone?: Tone) => void;
}

const ToastContext = createContext<ToastApi>({ push: () => undefined });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const remove = useCallback((id: number) => {
    setItems(prev => prev.filter(item => item.id !== id));
  }, []);

  const push = useCallback((message: string, tone: Tone = 'info') => {
    const id = ++counter.current;
    setItems(prev => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => remove(id), 5000);
  }, [remove]);

  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {items.map(item => (
          <div key={item.id} className={`toast toast-${item.tone}`}>
            <span className="toast-icon">
              {item.tone === 'success' ? <CheckCircle2 size={18} /> : item.tone === 'error' ? <TriangleAlert size={18} /> : <Info size={18} />}
            </span>
            <span>{item.message}</span>
            <button className="icon-button toast-close" onClick={() => remove(item.id)} aria-label="Dismiss"><X size={14} /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
