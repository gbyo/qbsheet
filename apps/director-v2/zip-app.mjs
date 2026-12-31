/**
 * Director for Windows as a zip that needs no installing: extract it anywhere, such as a USB stick, and open it.
 * Tournaments go in Documents, the same as for the installed app.
 *
 *   npm run app:build --workspace=@qbsheet/director-v2 -- --bundles nsis
 *   npm run app:zip --workspace=@qbsheet/director-v2 [-- debug]
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';

const here = path.dirname(fileURLToPath(import.meta.url));
const built = path.join(here, 'src-tauri/target', process.argv[2] ?? 'release');
const { productName, version } = JSON.parse(
  readFileSync(path.join(here, 'src-tauri/tauri.conf.json'), 'utf8'),
);

const files = {
  'QBSheet Director.exe': readFileSync(path.join(built, 'qbsheet-director-app.exe')),
  'qbsheet-hub.exe': readFileSync(path.join(built, 'qbsheet-hub.exe')),
  'Read me.txt': strToU8(
    [
      'QBSheet Director',
      '',
      '1. Choose Extract All. Director does not open from inside the zip.',
      '2. Open QBSheet Director in the new folder. Keep the files in it together.',
      '',
      'If Windows asks about the firewall and you cannot allow it, press Cancel. Rooms connect over the internet.',
      'Your tournaments are in Documents, in the QBSheet folder.',
      '',
    ].join('\r\n'),
  ),
};
// Director's own pages, and Scorer for rooms at a venue with no internet. The same as the installer holds.
for (const [name, pages] of [
  ['ui', path.join(here, 'dist')],
  ['scorer', path.join(here, '../../dist')],
]) {
  for (const entry of readdirSync(pages, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    files[`${name}/${path.relative(pages, file).replaceAll(path.sep, '/')}`] = readFileSync(file);
  }
}
const folder = path.join(here, 'zip');
mkdirSync(folder, { recursive: true });
const zip = path.join(folder, `${productName.replaceAll(' ', '-')}-${version}-windows.zip`);
writeFileSync(zip, zipSync({ [productName]: files }));
console.log(zip);
