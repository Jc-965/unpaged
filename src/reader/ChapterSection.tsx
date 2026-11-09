import { memo, useCallback, useLayoutEffect, useRef } from 'react';

export interface SectionContent {
  html: string;
  bodyClass?: string;
  lang?: string;
  dir?: string;
}

interface Props {
  index: number;
  /** Sanitized markup and body attributes, or undefined while the section is a placeholder. */
  content: SectionContent | undefined;
  register: (index: number, el: HTMLElement | null) => void;
  /** Called in a layout effect after the markup is in the DOM and before paint. */
  onContentReady: (index: number) => void;
}

/**
 * One spine item. Placeholders are empty sections whose height the Reader sets imperatively.
 * The explicit height is cleared in the same layout pass that inserts the content, so the
 * section never paints in an inconsistent state.
 */
export const ChapterSection = memo(function ChapterSection({ index, content, register, onContentReady }: Props) {
  const ref = useRef<HTMLElement | null>(null);
  const setRef = useCallback(
    (el: HTMLElement | null) => {
      ref.current = el;
      register(index, el);
    },
    [index, register],
  );

  useLayoutEffect(() => {
    if (content === undefined || !ref.current) return;
    ref.current.style.height = '';
    onContentReady(index);
  }, [content, index, onContentReady]);

  return (
    <section ref={setRef} className="chapter-section" data-spine={index}>
      {content !== undefined ? (
        <div
          className={content.bodyClass ? `chapter-body ${content.bodyClass}` : 'chapter-body'}
          lang={content.lang}
          dir={content.dir}
          dangerouslySetInnerHTML={{ __html: content.html }}
        />
      ) : null}
    </section>
  );
});
