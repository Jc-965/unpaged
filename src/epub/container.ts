import { firstByLocalName, byLocalName, parseXml } from './xml.ts';

const OPF_TYPE = 'application/oebps-package+xml';

/** Returns the zip path of the package document named in META-INF/container.xml. */
export function parseContainer(xml: string): string {
  const doc = parseXml(xml);
  const rootfiles = byLocalName(doc, 'rootfile');
  const match =
    rootfiles.find((el) => el.getAttribute('media-type') === OPF_TYPE) ?? firstByLocalName(doc, 'rootfile');
  const path = match?.getAttribute('full-path');
  if (!path) throw new Error('container.xml has no rootfile');
  return path.replace(/^\//, '');
}
