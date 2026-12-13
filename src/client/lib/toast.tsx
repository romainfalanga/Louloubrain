/** Petits messages qui apparaissent en bas de l'écran, puis s'effacent. */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

type Kind = "info" | "ok" | "error";

interface ToastItem {
  id: number;
  kind: Kind;
  text: string;
  action?: { label: string; run: () => void };
}

type Notify = (text: string, kind?: Kind, action?: ToastItem["action"]) => void;

const ToastContext = createContext<Notify>(() => undefined);

export function useToast(): Notify {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback<Notify>(
    (text, kind = "info", action) => {
      const id = nextId.current++;
      setItems((list) => [...list.slice(-2), { id, kind, text, action }]);
      window.setTimeout(() => dismiss(id), action ? 8000 : 4500);
    },
    [dismiss],
  );

  const value = useMemo(() => notify, [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast toast-${item.kind}`}>
            <span>{item.text}</span>
            {item.action && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  item.action?.run();
                  dismiss(item.id);
                }}
              >
                {item.action.label}
              </button>
            )}
            <button type="button" className="toast-close" aria-label="Fermer ce message" onClick={() => dismiss(item.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
