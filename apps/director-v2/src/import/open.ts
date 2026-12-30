/** Turns what a director drops into texts to read. Google packs a form's responses and a folder into a zip. */
import { strFromU8, unzip, type UnzipFileInfo } from 'fflate';

export interface Text {
  name: string;
  text: string;
}
export interface Unopened {
  name: string;
  problem: string;
}

const MOST_BYTES = 30 * 1024 * 1024;
const MOST_FILES = 2000;

export async function openFile(file: File): Promise<(Text | Unopened)[]> {
  const { name } = file;
  if (file.size > MOST_BYTES) return [{ name, problem: 'This file is too large to be a game.' }];
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
    if (!zipped) return [{ name, text: new TextDecoder().decode(bytes) }];
    return await openZip(name, bytes);
  } catch {
    return [{ name, problem: 'This file could not be opened. Download it again, then drop it here.' }];
  }
}

async function openZip(name: string, bytes: Uint8Array): Promise<(Text | Unopened)[]> {
  let total = 0;
  let files = 0;
  let office = false;
  let tooLarge = false;
  const wanted = ({ name: path, originalSize }: UnzipFileInfo) => {
    if (path === '[Content_Types].xml') office = true;
    if (path.endsWith('/') || path.startsWith('__MACOSX/') || path.split('/').at(-1)?.startsWith('.'))
      return false;
    total += originalSize;
    files += 1;
    tooLarge ||= total > MOST_BYTES || files > MOST_FILES;
    return !tooLarge && !office;
  };
  const found = await new Promise<Record<string, Uint8Array>>((ok, no) =>
    unzip(bytes, { filter: wanted }, (error, all) => (error ? no(error) : ok(all))),
  );
  // Word and Excel files are zips too, of parts that make no sense alone.
  if (office)
    return [
      { name, problem: 'Open this file, copy everything in it, and paste it here. Or save it as a CSV.' },
    ];
  if (tooLarge) return [{ name, problem: 'This zip is too large. Unzip it and drop the files instead.' }];
  const all = Object.entries(found);
  if (!all.length) return [{ name, problem: 'This zip is empty.' }];
  return all.map(([path, data]) => ({ name: path.split('/').at(-1) ?? path, text: strFromU8(data) }));
}
