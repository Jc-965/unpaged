import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { SearchHit } from '../../epub/book-source.ts';
import type { PanelProps } from './panel-types.ts';
import { groupHitsBySpine, splitSnippet, summarizeResults } from './search-panel-logic.ts';

const DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;
const RESULT_LIMIT = 300;

interface Results {
  /** The query the hits were computed for. Highlighting and navigation use this, not the live input value. */
  query: string;
  hits: SearchHit[];
}

const MARK_STYLE = { background: 'color-mix(in srgb, var(--accent) 25%, transparent)', color: 'inherit' } as const;

/** Full-text search over the book. The panel stays open after a jump so the reader can step through hits. */
export function SearchPanel({ structure, session, onNavigate }: PanelProps) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [status, setStatus] = useState<'idle' | 'searching' | 'failed'>('idle');
  const [active, setActive] = useState<{ spine: number; occurrence: number } | null>(null);
  // Every query change bumps the counter. A response whose id no longer matches is stale and is dropped.
  const requestId = useRef(0);

  const trimmed = query.trim();

  useEffect(() => {
    const id = ++requestId.current;
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setResults(null);
      setStatus('idle');
      return;
    }
    const timer = setTimeout(() => {
      setStatus('searching');
      session.search(trimmed, RESULT_LIMIT).then(
        (hits) => {
          if (id !== requestId.current) return;
          setResults({ query: trimmed, hits });
          setActive(null);
          setStatus('idle');
        },
        () => {
          if (id !== requestId.current) return;
          setResults(null);
          setStatus('failed');
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed, session]);

  const searched = results?.query ?? '';
  const groups = results ? groupHitsBySpine(results.hits, structure.spine) : [];

  const go = (hit: SearchHit) => {
    onNavigate({ spine: hit.spine, match: { query: searched, occurrence: hit.occurrence } });
    setActive({ spine: hit.spine, occurrence: hit.occurrence });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const first = results?.hits[0];
    if (!first) return;
    e.preventDefault();
    go(first);
  };

  let summary = '';
  if (status === 'searching') summary = 'Searching…';
  else if (status === 'failed') summary = 'Couldn’t search this book. Try again.';
  else if (results) summary = summarizeResults(results.hits.length, groups.length, RESULT_LIMIT);

  return (
    <div className="text-sm">
      <div role="search" className="sticky top-0 z-10 px-4 pt-3 pb-2" style={{ background: 'var(--surface)' }}>
        <label htmlFor={inputId} className="sr-only">
          Search in book
        </label>
        <input
          id={inputId}
          type="text"
          autoFocus={!window.matchMedia('(hover: none)').matches}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search in book"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          className="w-full rounded border bg-transparent px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)', color: 'var(--fg)' }}
        />
        <p aria-live="polite" className="mt-1.5 min-h-4 text-xs" style={{ color: 'var(--muted)' }}>
          {summary}
        </p>
      </div>

      {groups.length > 0 && (
        <ul className="pb-3">
          {groups.map((group) => (
            <li key={group.spine}>
              <h3 className="flex items-baseline gap-2 px-4 pt-3 pb-1 text-xs font-medium" style={{ color: 'var(--muted)' }}>
                <span className="min-w-0 flex-1 truncate">{group.title}</span>
                <span className="tabular-nums">{group.hits.length}</span>
              </h3>
              <ul>
                {group.hits.map((hit) => {
                  const isActive = active?.spine === hit.spine && active.occurrence === hit.occurrence;
                  return (
                    <li key={hit.occurrence}>
                      <button
                        type="button"
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => go(hit)}
                        className="w-full px-4 py-1.5 text-left leading-snug break-words hover:bg-[color-mix(in_srgb,var(--fg)_6%,transparent)]"
                        style={{ color: isActive ? 'var(--accent)' : 'inherit' }}
                      >
                        {splitSnippet(hit.snippet, searched).map((segment, i) =>
                          segment.match ? (
                            <mark key={i} style={MARK_STYLE}>
                              {segment.text}
                            </mark>
                          ) : (
                            <span key={i}>{segment.text}</span>
                          ),
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
