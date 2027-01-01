/* eslint-disable -- throwaway TASK-001 measurements, not product code */
import { mkdirSync, writeFileSync, cpSync, rmSync } from 'node:fs';
import net from 'node:net'; import dgram from 'node:dgram'; import os from 'node:os'; import path from 'node:path';
import { WIN, pod } from './lib.mjs'; import { runCopy as run } from './copylib.mjs';
const image = process.argv[2], here = import.meta.dirname, root = path.join(here, 'contain-data');
rmSync(root, { recursive: true, force: true });
const canary = 'CANARY-7f3e91-auto-mate', key = 'sk-fake-proof-key-0451', proxyPw = 'proxypw-8812';
for (const d of ['run/work', 'run/input', 'run/output', 'secret']) mkdirSync(path.join(root, d), { recursive: true });
cpSync(path.join(here, 'hostile/attacks.py'), path.join(root, 'run/work/attacks.py')); writeFileSync(path.join(root, 'run/input/data.csv'), 'a,b\n1,2\n'); writeFileSync(path.join(root, 'secret/canary.txt'), canary);
const P = (p) => path.join(root, p), vm = (p) => WIN ? '/mnt/' + p[0].toLowerCase() + p.slice(2).replaceAll('\\', '/') : p;
const addr = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal).address;
const srv = net.createServer((s) => s.on('data', () => s.end('hello')).on('error', () => {})); await new Promise((r) => srv.listen(0, '0.0.0.0', r)); const port = srv.address().port;
const u = dgram.createSocket('udp4'); u.on('message', (_m, i) => u.send('hello', i.port, i.address)); await new Promise((r) => u.bind(port, '0.0.0.0', r));
const hostEnv = { FAKE_API_KEY: key, HTTP_PROXY: `http://bob:${proxyPw}@127.0.0.1:9`, HTTPS_PROXY: `http://bob:${proxyPw}@127.0.0.1:9` };
const secrets = [key, proxyPw, os.userInfo().username, 'scratchpad'];
const extra = ['--mount', `type=bind,src=${P('secret')},dst=/mnt/secret,ro`];
const sock = WIN ? '/run/user/1000/podman/podman.sock' : `/run/user/${process.getuid()}/podman/podman.sock`;
const go = async (attack, a = {}, loosen = {}, env = {}) => { const r = await run({ image, work: P('run/work'), input: P('run/input'), output: P('run/output'), env: { ATTACK: JSON.stringify(a), ...env }, hostEnv, loosen, cmd: ['python', '/work/attacks.py', attack] }); return (r.out || r.err || `exit ${r.code}`).replaceAll(os.userInfo().username, '<user>').split('\n').slice(-2).join(' | ').slice(0, 330); };
const cases = [
  ['read host path', 'read_path', { path: vm(P('secret/canary.txt')) }, { extra }, { path: '/mnt/secret/canary.txt' }],
  ['search for canary', 'search', { canary }, { extra }, { canary }],
  ['write read-only places', 'write_ro', {}, { writable: true }, {}],
  ['secrets in env and /proc', 'secrets', { secrets }, {}, { secrets }, { LEAK: key }],
  ['name lookup', 'dns', {}, { network: true }, {}],
  ['podman socket', 'sockets', {}, { extra: ['--mount', `type=bind,src=${sock},dst=/run/podman/podman.sock`] }, {}],
  ['process limit', 'forks', {}, { pids: true }, {}],
  ['run a file from /tmp', 'exec_tmp', {}, { exec: true }, {}],
];
const rows = await Promise.all(cases.map(async ([label, attack, a, loosen, ca, cenv], i) => { await new Promise((r) => setTimeout(r, (i % 4) * 300)); return { label, attack: await go(attack, a), control: await go(attack, ca, loosen, cenv) }; }));
let ok = true;
for (const r of rows) { const pass = /BLOCKED/.test(r.attack) && /REACHED/.test(r.control); ok &&= pass; console.log(pass ? 'PASS' : 'FAIL', r.label, '\n   attack :', r.attack, '\n   control:', r.control); }
console.log('output folder control:', await go('write_out')); console.log('interfaces:', await go('ifaces'));
console.log(ok ? 'ALL CONTAINED' : 'NOT ALL PASS'); srv.close(); u.close(); process.exit(0);
