// Writes examples/deploy-demo.cast. Everything in it is made up.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const events = [];
let t = 0;
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const at = (gap, code, data) => events.push([(t += gap), code, data]);
const out = (gap, data) => at(gap, 'o', data);
const prompt = () => out(0.25, '\x1b[1;32mdemo\x1b[0m:\x1b[1;34m~/shop\x1b[0m$ ');
const type = (text) => {
  for (const ch of text) out(0.04 + random() * 0.09, ch);
  out(0.35, '\r\n');
};

at(0.1, 'm', 'Set up');
prompt();
type('git config user.email demo@example.com');
prompt();
out(6, '');
type('export AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE');
prompt();
type('cat .env');
out(0.1, '\x1b[36mDATABASE_URL\x1b[0m=postgres://shop:not-a-real');
out(0.05, '\x1b[0m-password@db.example.com/shop\r\n\x1b[36mMAIL_PASSWORD\x1b[0m=fake-\x1b[33mmail-pass\x1b[0m\r\n');
prompt();
at(0.2, 'm', 'Build');
type('make build');
const steps = 24;
for (let i = 1; i <= steps; i++) {
  const bar = '█'.repeat(i) + '░'.repeat(steps - i);
  out(i === 9 ? 7 : 0.22, `\r\x1b[33mbuilding\x1b[0m ${bar} ${String(Math.round((i / steps) * 100)).padStart(3)}%`);
}
out(0.3, '\r\n\x1b[1;32m✔\x1b[0m 48 modules, 0 errors\r\n');
prompt();
at(0.2, 'm', 'Deploy');
type('./deploy.sh staging');
for (const line of ['Uploading bundle', 'Running migrations', 'Restarting web-1', 'Restarting web-2']) {
  out(0.5, `  ${line.padEnd(24, ' ')}`);
  out(line.startsWith('Running') ? 9 : 0.9, '\x1b[32mdone\x1b[0m\r\n');
}
out(0.4, '\r\nLive at \x1b[4mhttps://staging.example.com\x1b[0m\r\nNotified demo@example.com\r\n');
prompt();
type('exit');
at(0.1, 'x', '0');

const header = {
  version: 3,
  term: { cols: 84, rows: 22, type: 'xterm-256color' },
  title: 'Deploying the demo shop (made up)',
  env: { SHELL: '/bin/bash' },
};
let prev = 0;
const lines = events.map(([time, code, data]) => {
  const ms = Math.round(time * 1000);
  const line = `[${((ms - prev) / 1000).toFixed(3)}, ${JSON.stringify(code)}, ${JSON.stringify(data)}]`;
  prev = ms;
  return line;
});
const file = fileURLToPath(new URL('../examples/deploy-demo.cast', import.meta.url));
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, [JSON.stringify(header), ...lines].join('\n') + '\n');
