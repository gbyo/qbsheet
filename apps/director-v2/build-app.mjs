/**
 * What the installed app holds: the Director pages, Scorer for rooms at a venue with no internet, and
 * qbsheet-hub for the computer it is built for.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const crates = path.resolve(here, '../../crates');
const run = (program, args, cwd) => execFileSync(program, args, { cwd, stdio: 'inherit' });
const debug = process.env.TAURI_ENV_DEBUG === 'true';
const triple =
  process.env.TAURI_ENV_TARGET_TRIPLE ??
  /host: (\S+)/.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))[1];
const exe = triple.includes('windows') ? '.exe' : '';

const vite = path.resolve(here, '../../node_modules/vite/bin/vite.js');
run(process.execPath, [vite, 'build'], here);
run(process.execPath, [vite, 'build', '--mode', 'away'], here);
run(process.execPath, [vite, 'build'], path.resolve(here, '../..'));

function hub(target) {
  const args = ['build', '--locked', '-p', 'qb-hub', '--target', target, ...(debug ? [] : ['--release'])];
  run('cargo', args, crates);
  const target_dir = process.env.CARGO_TARGET_DIR ?? path.join(crates, 'target');
  return path.join(target_dir, target, debug ? 'debug' : 'release', `qbsheet-hub${exe}`);
}

const binaries = path.join(here, 'src-tauri/binaries');
mkdirSync(binaries, { recursive: true });
const out = path.join(binaries, `qbsheet-hub-${triple}${exe}`);
if (triple === 'universal-apple-darwin') {
  // Tauri also looks for the program of each kind of Mac on its own.
  const both = ['aarch64-apple-darwin', 'x86_64-apple-darwin'].map((target) => {
    const one = path.join(binaries, `qbsheet-hub-${target}`);
    copyFileSync(hub(target), one);
    return one;
  });
  run('lipo', ['-create', '-output', out, ...both], here);
} else {
  copyFileSync(hub(triple), out);
}
