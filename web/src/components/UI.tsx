import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import type { PropsWithChildren, ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, CircleAlert, Info, ShieldAlert, X, XCircle } from 'lucide-react';
import type { ToastItem } from '../types';


interface ConfirmOptions { title: string; description: string; confirmText?: string }
const ConfirmContext = createContext<((options: ConfirmOptions) => Promise<boolean>) | null>(null);
export function ConfirmProvider({ children }: PropsWithChildren) {
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((result: boolean) => void) | null>(null);
  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>(resolve => {
    resolver.current?.(false); resolver.current = resolve; setRequest(options);
  }), []);
  const finish = (result: boolean) => { resolver.current?.(result); resolver.current = null; setRequest(null); };
  return <ConfirmContext.Provider value={confirm}>{children}
    <Modal open={request !== null} onClose={() => finish(false)} title={request?.title ?? '确认操作'} className="confirm-modal" footer={<><button className="button button-secondary" onClick={() => finish(false)}>取消</button><button className="button button-danger" onClick={() => finish(true)}>{request?.confirmText ?? '确认执行'}</button></>}>
      <div className="confirm-warning"><ShieldAlert size={22} /><p>{request?.description}</p></div>
    </Modal>
  </ConfirmContext.Provider>;
}
export function useConfirm() {
  const context = useContext(ConfirmContext);
  if (!context) throw new Error('useConfirm 必须在 ConfirmProvider 中使用');
  return context;
}

interface ModalProps extends PropsWithChildren {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  description?: string;
  className?: string;
  footer?: ReactNode;
}

export function Modal({ open, onClose, title, eyebrow, description, className = '', footer, children }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const titleId = useId();
  const descriptionId = useId();
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => {
      const first = panelRef.current?.querySelector<HTMLElement>('[autofocus], input:not(:disabled), textarea:not(:disabled), select:not(:disabled)')
        ?? panelRef.current?.querySelector<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]');
      (first || panelRef.current)?.focus();
    }, 40);
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = [...panelRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')]
        .filter(element => element.offsetParent !== null);
      if (!focusable.length) { event.preventDefault(); panelRef.current.focus(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) { event.preventDefault(); last.focus(); }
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

  return <AnimatePresence>
    {open && <motion.div className="modal-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={event => { if (event.target === event.currentTarget) closeRef.current(); }}>
      <motion.div ref={panelRef} className={`modal-panel ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} tabIndex={-1}
        initial={{ opacity: 0, y: 16, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.99 }} transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}>
        <header className="modal-header">
          <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2 id={titleId}>{title}</h2>{description && <p id={descriptionId}>{description}</p>}</div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭对话框"><X size={18} /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </motion.div>
    </motion.div>}
  </AnimatePresence>;
}

export function ToastViewport({ toasts, dismiss }: { toasts: ToastItem[]; dismiss: (id: number) => void }) {
  return <div className="toast-viewport" aria-live="polite" aria-atomic="false">
    <AnimatePresence initial={false}>
      {toasts.map(toast => {
        const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? XCircle : Info;
        return <motion.div layout key={toast.id} className={`toast toast-${toast.tone}`} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={{ duration: 0.2 }}>
          <span className="toast-icon"><Icon size={19} /></span>
          <div><strong>{toast.title}</strong>{toast.description && <p>{toast.description}</p>}</div>
          <button type="button" onClick={() => dismiss(toast.id)} aria-label="关闭通知"><X size={15} /></button>
        </motion.div>;
      })}
    </AnimatePresence>
  </div>;
}

export function StatusPill({ tone, label, pulse = false }: { tone: string; label: string; pulse?: boolean }) {
  return <span className={`status-pill status-${tone}`}><i className={pulse ? 'pulse' : ''} aria-hidden="true" />{label}</span>;
}

export function PageHeading({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description: string; actions?: ReactNode }) {
  return <header className="page-heading"><div className="page-heading-copy">{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1><p>{description}</p></div>{actions && <div className="page-actions">{actions}</div>}</header>;
}

export function FormField({ label, htmlFor, hint, error, required, full = false, children }: { label: string; htmlFor?: string; hint?: string; error?: string; required?: boolean; full?: boolean; children: ReactNode }) {
  const hintId = htmlFor ? `${htmlFor}-hint` : undefined;
  return <div className={`field ${full ? 'full' : ''} ${error ? 'field-invalid' : ''}`}>
    <label htmlFor={htmlFor}>{label}{required && <span className="required-mark" aria-hidden="true">*</span>}</label>
    {children}
    {error ? <small className="field-error" role="alert"><CircleAlert size={13} />{error}</small> : hint && <small id={hintId}>{hint}</small>}
  </div>;
}

export function FormMessage({ children, tone = 'error' }: { children: ReactNode; tone?: 'error' | 'info' | 'success' }) {
  const Icon = tone === 'error' ? CircleAlert : tone === 'success' ? CheckCircle2 : Info;
  return <p className={`form-message form-${tone}`} role={tone === 'error' ? 'alert' : 'status'}><Icon size={16} />{children}</p>;
}
