import { useLayoutEffect, useRef, type ComponentProps } from 'react';

type DialogProps = Omit<ComponentProps<'dialog'>, 'open' | 'onClose'> & { onClose: () => void };

// The native modal keeps focus inside the active layer and restores it on close.
export function Dialog({ onClose, children, ...props }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog
      .querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled), select:not(:disabled)')
      ?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      {...props}
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
