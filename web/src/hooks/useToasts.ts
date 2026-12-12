import { useCallback, useEffect, useRef, useState } from 'react';
import type { Notify, ToastItem } from '../types';

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback<Notify>(
    (tone, title, description) => {
      const id = ++nextId.current;
      setToasts((current) => [...current.slice(-3), { id, tone, title, description }]);
      timers.current.set(
        id,
        window.setTimeout(() => dismiss(id), tone === 'error' ? 6500 : 4200),
      );
    },
    [dismiss],
  );

  const stopTimers = useCallback(() => {
    timers.current.forEach((timer) => clearTimeout(timer));
    timers.current.clear();
  }, []);
  useEffect(() => stopTimers, [stopTimers]);
  const clearToasts = useCallback(() => {
    stopTimers();
    setToasts([]);
  }, [stopTimers]);

  return { toasts, notify, dismiss, clearToasts };
}
