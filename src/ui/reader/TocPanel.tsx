import { useEffect, useMemo, useRef, useState } from 'react';
import type { PanelProps } from './panel-types.ts';
import { buildRows, filterRows, highlightedRowId, initialExpanded, spineStartPercents, visibleRows, type TocRow } from './toc-panel-logic.ts';

const INDENT_PX = 14;

/** Table of contents: a collapsible tree with a filter, the current chapter marked and centered on open. */
export function TocPanel({ structure, currentSpine, onNavigate, onClose }: PanelProps) {
  const rows = useMemo(() => buildRows(structure), [structure]);
  const percents = useMemo(() => spineStartPercents(structure.spine), [structure.spine]);
  const highlighted = useMemo(() => highlightedRowId(rows, currentSpine), [rows, currentSpine]);
  const [expanded, setExpanded] = useState(() => initialExpanded(rows, highlighted));
  const [query, setQuery] = useState('');
  const filtering = query.trim() !== '';
  const shown = filtering ? filterRows(rows, query) : visibleRows(rows, expanded);

  const currentRef = useRef<HTMLButtonElement>(null);

  // Runs once, on open. Toggling and filtering afterwards leave the scroll position alone.
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'center' });
  }, []);

  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const go = (row: TocRow) => {
    onNavigate(row.fragment ? { spine: row.spine, fragment: row.fragment } : { spine: row.spine });
    onClose();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-4 py-2" style={{ borderColor: 'var(--border)' }}>
        <label htmlFor="toc-filter" className="sr-only">
          Filter contents
        </label>
        <input
          id="toc-filter"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter contents"
          autoComplete="off"
          className="w-full appearance-none rounded border px-2 py-1 text-sm"
          style={{ background: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--fg)' }}
        />
      </div>

      {shown.length === 0 && (
        <p className="px-4 py-3 text-sm" style={{ color: 'var(--muted)' }}>
          {filtering ? 'No matching sections.' : 'No table of contents available.'}
        </p>
      )}
      <ul aria-label="Table of contents" className="min-h-0 flex-1 overflow-y-auto py-1">
        {shown.map((row) => {
          const isCurrent = row.id === highlighted;
          const isOpen = expanded.has(row.id);
          const showChevron = row.hasChildren && !filtering;
          return (
            <li key={row.id} className="flex items-start" style={{ paddingLeft: `${8 + row.depth * INDENT_PX}px` }}>
              {showChevron ? (
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${row.label}`}
                  onClick={() => toggle(row.id)}
                  className="mt-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded hover:opacity-70"
                  style={{ color: 'var(--muted)' }}
                >
                  <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true" className={`transition-transform ${isOpen ? 'rotate-90' : ''}`}>
                    <path d="M5 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              ) : (
                <span className="h-5 w-5 shrink-0" aria-hidden="true" />
              )}
              <button
                type="button"
                ref={isCurrent ? currentRef : undefined}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => go(row)}
                className={`flex min-w-0 flex-1 items-baseline gap-3 rounded py-1.5 pr-4 pl-1 text-left text-sm leading-snug hover:underline ${
                  row.hasChildren ? 'font-medium' : ''
                }`}
                style={{ color: isCurrent ? 'var(--accent)' : 'inherit' }}
              >
                <span className="min-w-0 flex-1 wrap-break-word">{row.label}</span>
                <span className="shrink-0 text-xs tabular-nums" style={{ color: 'var(--muted)' }}>
                  {Math.round(percents[row.spine] ?? 0)}%
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
