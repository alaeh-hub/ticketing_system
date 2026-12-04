import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

interface ToastInput {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Milliseconds before it hides. Defaults to 5s, 8s when there is an action. */
  duration?: number;
}
interface ToastItem extends ToastInput {
  id: number;
}

const ToastContext = createContext<((t: ToastInput) => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const push = useCallback((t: ToastInput) => setItems((l) => [...l.slice(-2), { ...t, id: nextId.current++ }]), []);
  const value = useMemo(() => push, [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <ToastView key={t.id} item={t} onDone={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastView({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, item.duration ?? (item.actionLabel ? 8000 : 5000));
    return () => clearTimeout(id);
  }, [item, onDone]);
  return (
    <div className="toast">
      <span>{item.message}</span>
      {item.actionLabel && (
        <button
          className="btn-link"
          onClick={() => {
            item.onAction?.();
            onDone();
          }}
        >
          {item.actionLabel}
        </button>
      )}
    </div>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}
