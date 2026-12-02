import { useEffect, useRef } from 'react';
import type { PropsWithChildren, ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastItem } from '../types';

interface ModalProps extends PropsWithChildren {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  className?: string;
  footer?: ReactNode;
}

export function Modal({ open, onClose, title, eyebrow, className = '', footer, children }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => {
      const first = panelRef.current?.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled), select:not(:disabled)') ?? panelRef.current?.querySelector<HTMLElement>('button:not(:disabled), [tabindex="0"]');
      (first || panelRef.current)?.focus();
    }, 40);
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = [...panelRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]')].filter(element => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      clearTimeout(timer);
      document.body.style.overflow = oldOverflow;
      document.removeEventListener('keydown', handleKey);
      previous?.focus();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && <motion.div className="modal-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
        <motion.button className="modal-backdrop" aria-label="关闭对话框" onClick={onClose} />
        <motion.div ref={panelRef} className={`modal-panel ${className}`} role="dialog" aria-modal="true" aria-labelledby="modal-title" tabIndex={-1}
          initial={{ opacity: 0, y: 22, scale: 0.96, filter: 'blur(8px)' }} animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, y: 12, scale: 0.97 }} transition={{ type: 'spring', stiffness: 360, damping: 30 }}>
          <header className="modal-header">
            <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2 id="modal-title">{title}</h2></div>
            <button type="button" className="icon-button" onClick={onClose} aria-label="关闭"><X size={18} /></button>
          </header>
          <div className="modal-body">{children}</div>
          {footer && <footer className="modal-footer">{footer}</footer>}
        </motion.div>
      </motion.div>}
    </AnimatePresence>
  );
}

export function ToastViewport({ toasts, dismiss }: { toasts: ToastItem[]; dismiss: (id: number) => void }) {
  return (
    <div className="toast-viewport" aria-live="polite" aria-atomic="false">
      <AnimatePresence initial={false}>
        {toasts.map(toast => {
          const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? XCircle : Info;
          return <motion.div layout key={toast.id} className={`toast toast-${toast.tone}`} initial={{ opacity: 0, x: 50, scale: 0.94 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 30, scale: 0.95 }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
            <span className="toast-icon"><Icon size={19} /></span>
            <div><strong>{toast.title}</strong>{toast.description && <p>{toast.description}</p>}</div>
            <button type="button" onClick={() => dismiss(toast.id)} aria-label="关闭通知"><X size={15} /></button>
          </motion.div>;
        })}
      </AnimatePresence>
    </div>
  );
}

export function StatusPill({ tone, label, pulse = false }: { tone: string; label: string; pulse?: boolean }) {
  return <span className={`status-pill status-${tone}`}><i className={pulse ? 'pulse' : ''} aria-hidden="true" />{label}</span>;
}

export function PageHeading({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{actions && <div className="page-actions">{actions}</div>}</header>;
}

