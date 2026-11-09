import { useEffect, useRef, type ReactNode } from 'react';

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** A right-side panel over the text. The reading column never reflows when it opens. */
export function Drawer({ title, onClose, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>('input, button, [tabindex]:not([tabindex="-1"])');
    first?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={title}
      className="drawer fixed inset-y-0 right-0 z-40 flex w-[min(400px,100vw)] flex-col border-l shadow-2xl"
      style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
    >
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
  );
}
