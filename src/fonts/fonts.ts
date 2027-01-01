import { deviceDb } from '../store/db.ts';

const registered = new Set<string>();

/** Registers one stored font file with the document. Idempotent per family. */
async function register(family: string, bytes: ArrayBuffer): Promise<void> {
  if (registered.has(family)) return;
  const face = new FontFace(family, bytes);
  await face.load();
  document.fonts.add(face);
  registered.add(family);
}

/** Loads every stored custom font. Failures are logged and skipped so one bad file cannot block the rest. */
export async function loadCustomFonts(): Promise<string[]> {
  const rows = await deviceDb.fonts.toArray();
  const names: string[] = [];
  for (const row of rows) {
    try {
      await register(row.family, await row.blob.arrayBuffer());
      names.push(row.family);
    } catch (err) {
      console.warn(`Could not load font ${row.family}`, err);
    }
  }
  return names;
}

/** Stores and registers a font file. The family name defaults to the file name without extension. */
export async function importFontFile(file: File, family?: string): Promise<string> {
  const name = (family ?? file.name.replace(/\.(ttf|otf|woff2?)$/i, '')).trim();
  if (!name) throw new Error('Font family name is empty');
  const bytes = await file.arrayBuffer();
  await register(name, bytes);
  await deviceDb.fonts.put({ family: name, blob: new Blob([bytes], { type: file.type || 'font/ttf' }) });
  return name;
}

export async function removeCustomFont(family: string): Promise<void> {
  await deviceDb.fonts.delete(family);
  for (const face of Array.from(document.fonts)) if (face.family === family) document.fonts.delete(face);
  registered.delete(family);
}

export async function listCustomFonts(): Promise<string[]> {
  return (await deviceDb.fonts.toArray()).map((r) => r.family);
}
