import { spawn } from 'node:child_process';

const procs = [
  { name: 'backend', cmd: 'node', args: ['packages/backend/dist/index.js'], color: '\x1b[36m' },
  { name: 'mcp', cmd: 'node', args: ['packages/mcp-server/dist/index.js', '--http'], color: '\x1b[35m' },
  { name: 'web', cmd: 'npm', args: ['--workspace=packages/web', 'run', 'preview'], color: '\x1b[32m' },
];

const children = [];
for (const p of procs) {
  const child = spawn(p.cmd, p.args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const prefix = `${p.color}[${p.name}]\x1b[0m `;
  child.stdout.on('data', (d) => process.stdout.write(d.toString().replace(/^/gm, prefix)));
  child.stderr.on('data', (d) => process.stderr.write(d.toString().replace(/^/gm, prefix)));
  children.push(child);
}

const shutdown = () => {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
