/** Build everything, start Director and open it. Without the installed app, this is how to run it. */
import { execSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = { ...process.env, CARGO_TARGET_DIR: path.join(root, 'crates/target') };
const run = (command, cwd = root) => execSync(command, { cwd, env, stdio: 'inherit' });
run('npm run build --workspace=@qbsheet/tournament-formats');
run('npx vite build');
run('npx vite build', path.join(root, 'apps/director-v2'));
// The pages a phone that directs gets from this computer.
run('npx vite build --mode away', path.join(root, 'apps/director-v2'));
run('cargo build -p qb-hub', path.join(root, 'crates'));

// Room codes open Scorer on qbsheet.com. The copy built here is for a venue with no internet.
const args = ['--ui', path.join(root, 'apps/director-v2/dist'), '--scorer', path.join(root, 'dist')];
args.push(...process.argv.slice(2));
const hub = spawn(path.join(root, 'crates/target/debug/qbsheet-hub'), args, {
  stdio: ['ignore', 'pipe', 'inherit'],
});
hub.stdout.once('data', (line) => {
  const { url, token } = JSON.parse(line);
  const address = `${url}#token=${token}`;
  console.log(`\nDirector is running at ${address}\nPress Control-C to stop it.`);
  if (process.platform === 'darwin' && !process.env.NO_OPEN) spawn('open', [address]);
});
hub.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGINT', () => hub.kill('SIGINT'));
