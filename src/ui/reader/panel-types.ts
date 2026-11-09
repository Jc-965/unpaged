import type { RefObject } from 'react';
import type { BookRecord, BookStructure, Location, NavTarget } from '../../types.ts';
import type { BookSession } from '../../epub/book-session.ts';
import type { ReaderHandle } from '../../reader/Reader.tsx';

/** Props shared by every panel in the right-hand drawer. */
export interface PanelProps {
  book: BookRecord;
  structure: BookStructure;
  session: BookSession;
  readerRef: RefObject<ReaderHandle | null>;
  /** Spine index the viewport is in. */
  currentSpine: number;
  /** Last captured reading position, undefined until the first restore completes. */
  current: Location | undefined;
  /** Jumps the reader. Pushes history. Panels usually close afterwards. */
  onNavigate: (target: NavTarget) => void;
  onClose: () => void;
}
