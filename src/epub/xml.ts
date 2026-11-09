/** XML parsing shared by the OPF, NCX, nav, and container parsers. Main thread only. */

export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Malformed XML');
  }
  return doc;
}

/** Finds descendants by local name regardless of namespace prefix. */
export function byLocalName(root: ParentNode, name: string): Element[] {
  return Array.from(root.querySelectorAll('*')).filter((el) => el.localName === name);
}

export function firstByLocalName(root: ParentNode, name: string): Element | undefined {
  return byLocalName(root, name)[0];
}
