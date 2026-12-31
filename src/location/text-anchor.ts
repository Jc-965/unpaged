/**
 * Maps between DOM positions and character offsets within a chapter root.
 * The offset counts every text node in document order, matching `root.textContent`.
 * Both directions use the same walker, so a position round trips exactly.
 *
 * Resolution for scrolling must land on text that has a box. Whitespace-only nodes between
 * blocks, text under display:none, and SVG metadata have no client rects, so `rectForOffset`
 * skips forward to the next text node that does.
 */

export interface TextPoint {
  node: Text;
  offset: number;
}

/** Decides whether a text node is laid out. Injectable so the logic is testable without layout. */
export type HasBox = (node: Text) => boolean;

export const defaultHasBox: HasBox = (node) => {
  if (!/\S/.test(node.data)) return false;
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  return range.getClientRects().length > 0;
};

function walker(root: Node): TreeWalker {
  return root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT);
}

export function textLength(root: Node): number {
  let total = 0;
  const w = walker(root);
  while (w.nextNode()) total += (w.currentNode as Text).data.length;
  return total;
}

/** Finds the text node and local offset for a chapter offset. Clamps to the last character. */
export function offsetToPoint(root: Node, offset: number): TextPoint | undefined {
  const w = walker(root);
  let consumed = 0;
  let last: Text | undefined;
  while (w.nextNode()) {
    const node = w.currentNode as Text;
    const len = node.data.length;
    if (offset < consumed + len) return { node, offset: Math.max(0, offset - consumed) };
    consumed += len;
    if (len > 0) last = node;
  }
  return last ? { node: last, offset: Math.max(0, last.data.length - 1) } : undefined;
}

/**
 * Like offsetToPoint, but the result is on a text node with a box. Searches forward from the
 * offset, then backward, and returns undefined when the chapter has no laid-out text at all.
 */
export function offsetToVisiblePoint(root: Node, offset: number, hasBox: HasBox = defaultHasBox): TextPoint | undefined {
  const nodes: Text[] = [];
  const w = walker(root);
  while (w.nextNode()) nodes.push(w.currentNode as Text);
  if (nodes.length === 0) return undefined;

  let consumed = 0;
  let index = nodes.length - 1;
  let local = Math.max(0, (nodes[index]?.data.length ?? 1) - 1);
  for (let i = 0; i < nodes.length; i++) {
    const len = nodes[i]!.data.length;
    if (offset < consumed + len) {
      index = i;
      local = offset - consumed;
      break;
    }
    consumed += len;
  }
  if (hasBox(nodes[index]!)) {
    const node = nodes[index]!;
    const first = node.data.search(/\S/);
    return { node, offset: Math.max(first === -1 ? 0 : first, Math.min(local, node.data.length - 1)) };
  }
  for (let i = index + 1; i < nodes.length; i++) {
    if (hasBox(nodes[i]!)) return { node: nodes[i]!, offset: Math.max(0, nodes[i]!.data.search(/\S/)) };
  }
  for (let i = index - 1; i >= 0; i--) {
    if (hasBox(nodes[i]!)) {
      const node = nodes[i]!;
      const lastNonSpace = node.data.replace(/\s+$/, '').length - 1;
      return { node, offset: Math.max(0, lastNonSpace) };
    }
  }
  return undefined;
}

/** Converts a (node, offset) pair anywhere under root to a chapter offset. Element positions resolve to the next text. */
export function pointToOffset(root: Node, node: Node, offset: number): number {
  let target: Node | null = node;
  let localOffset = offset;
  if (node.nodeType !== Node.TEXT_NODE) {
    // Caret in an element: take the child at offset, then its first text descendant.
    const child = node.childNodes[offset] ?? null;
    target = child ? (firstText(child) ?? nextTextAfter(root, child)) : nextTextAfter(root, node);
    localOffset = 0;
    if (!target) return textLength(root);
  }
  const w = walker(root);
  let consumed = 0;
  while (w.nextNode()) {
    const current = w.currentNode as Text;
    if (current === target) return consumed + Math.min(localOffset, current.data.length);
    consumed += current.data.length;
  }
  return consumed;
}

function firstText(node: Node): Text | null {
  if (node.nodeType === Node.TEXT_NODE) return node as Text;
  const w = walker(node);
  return (w.nextNode() as Text | null) ?? null;
}

function nextTextAfter(root: Node, node: Node): Text | null {
  const w = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_ALL);
  w.currentNode = node;
  while (w.nextNode()) {
    const n = w.currentNode;
    if (n.nodeType === Node.TEXT_NODE && !node.contains(n)) return n as Text;
  }
  return null;
}

/**
 * Client rect of the laid-out character nearest to `offset`, or undefined when the chapter has
 * no laid-out text. The range covers one character so the rect has a height.
 */
export function rectForOffset(root: Node, offset: number, hasBox: HasBox = defaultHasBox): DOMRect | undefined {
  const point = offsetToVisiblePoint(root, offset, hasBox);
  if (!point) return undefined;
  const range = root.ownerDocument!.createRange();
  const end = Math.min(point.node.data.length, point.offset + 1);
  range.setStart(point.node, Math.min(point.offset, end - 1 < 0 ? 0 : end - 1));
  range.setEnd(point.node, end);
  const rects = range.getClientRects();
  return rects.length > 0 ? rects[0]! : range.getBoundingClientRect();
}

/** Offset of the first character of the element with `id`, or undefined. */
export function offsetForFragment(root: Element, id: string): number | undefined {
  const el = root.querySelector(`[id="${CSS.escape(id)}"]`) ?? root.querySelector(`a[name="${CSS.escape(id)}"]`);
  if (!el) return undefined;
  const text = firstText(el) ?? nextTextAfter(root, el);
  return text ? pointToOffset(root, text, 0) : undefined;
}

/** Offset of the nth (zero-based) case-insensitive occurrence of `query` in the chapter text. */
export function offsetOfOccurrence(root: Node, query: string, n: number): number | undefined {
  const text = (root.textContent ?? '').toLowerCase();
  const needle = query.trim().toLowerCase();
  if (!needle) return undefined;
  let from = 0;
  for (let i = 0; ; i++) {
    const at = text.indexOf(needle, from);
    if (at === -1) return undefined;
    if (i === n) return at;
    from = at + needle.length;
  }
}

/** A short excerpt starting at `offset`, for bookmarks and history chips. */
export function snippetAt(root: Node, offset: number, length = 80): string {
  const text = root.textContent ?? '';
  return text.slice(offset, offset + length).replace(/\s+/g, ' ').trim();
}

/**
 * Re-finds a saved position when the text at `offset` no longer matches `snippet`.
 * Returns the offset of the snippet's nearest occurrence, or the original offset.
 */
export function reconcileOffset(root: Node, offset: number, snippet: string | undefined): number {
  const probe = snippet?.slice(0, 40).trim() ?? '';
  if (probe.length < 8 || snippetAt(root, offset).startsWith(probe)) return offset;

  // Snippets have collapsed whitespace, but offsets count the original text. Matching any run of
  // whitespace between the words finds the snippet without converting between the two.
  const pattern = new RegExp(probe.split(' ').map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\s+'), 'g');
  let best: number | undefined;
  for (const match of (root.textContent ?? '').matchAll(pattern)) {
    if (best === undefined || Math.abs(match.index - offset) < Math.abs(best - offset)) best = match.index;
  }
  return best ?? offset;
}
