import { useEffect, useRef, type ReactNode } from 'react';

interface Props {
  title: string;
  /** False while the exit animation plays. The parent unmounts after it ends. */
  open: boolean;
  /** Dim the page behind the panel. Off for settings so the text stays visible as a live preview. */
  dim: boolean;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A panel over the text. A side drawer on wide screens and a bottom sheet on phones. The reading
 * column never reflows when it opens. The dim layer is purely visual (pointer-events none), so
 * caret hit testing behind the panel still reaches the text; a pointer down outside the panel
 * closes it.
 */
export function Drawer({ title, open, dim, onClose, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On touch screens an autofocused field opens the keyboard and moves the page, so focus only
    // moves to the panel where a keyboard is physical.
    if (window.matchMedia('(hover: none)').matches) return;
    const first = ref.current?.querySelector<HTMLElement>('input, button, [tabindex]:not([tabindex="-1"])');
    first?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target || ref.current?.contains(target) || target.closest('.reader-toolbar')) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open, onClose]);
  return (
    <>
      {dim && <div className={`drawer-backdrop${open ? '' : ' drawer-backdrop-closing'}`} aria-hidden="true" />}
      <div
        ref={ref}
        role="dialog"
        aria-label={title}
        className={`drawer${open ? '' : ' drawer-closing'}`}
        style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
      >
        <div className="drawer-handle" aria-hidden="true" />
        <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--border)' }}>
          <h2 className="text-sm font-semibold tracking-wide uppercase" style={{ color: 'var(--muted)' }}>
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close panel" className="rounded px-2 py-1 text-lg leading-none hover:opacity-70">
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </>
  );
}
