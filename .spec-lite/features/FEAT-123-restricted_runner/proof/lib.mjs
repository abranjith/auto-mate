/* eslint-disable -- throwaway TASK-001 measurements, not product code */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
export const WIN = process.platform === 'win32';
export const PODMAN = WIN ? `${process.env.LOCALAPPDATA}\\Programs\\Podman\\podman.exe` : 'podman';
export const CONN = WIN ? ['--connection', 'podman-machine-default'] : [];
export function pod(args, { env, timeout = 120000 } = {}) {
  const t = performance.now();
  const r = spawnSync(PODMAN, [...CONN, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout, maxBuffer: 64e6, windowsHide: true });
  return { code: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim(), ms: Math.round(performance.now() - t) };
}
export function podAsync(args, { env, onSpawn } = {}) {
  const t = performance.now();
  return new Promise((res) => { const c = spawn(PODMAN, [...CONN, ...args], { env: { ...process.env, ...env }, windowsHide: true }); onSpawn?.(c); let out = '', err = '';
    c.stdout.on('data', (d) => out += d); c.stderr.on('data', (d) => err += d); c.on('close', (code) => res({ code, out: out.trim(), err: err.trim(), ms: Math.round(performance.now() - t) })); });
}
/** The exact flags of TASK-004. `loosen` replaces or drops them, for the controls only. */
export function createArgs({ image, name = `automate-proof-${randomBytes(4).toString('hex')}`, work, input, output, env = {}, memory = '1g', timeout = 90, cmd, loosen = {} }) {
  const mount = (src, dst, ro) => ['--mount', `type=bind,src=${src},dst=${dst}${ro ? ',ro' : ''}`];
  return { name, args: ['create', '--name', name, '--label', 'automate=proof',
    ...(loosen.network ? [] : ['--network', 'none']),
    ...(loosen.writable ? [] : ['--read-only', '--read-only-tmpfs=false']),
    '--tmpfs', loosen.exec ? '/tmp:rw,size=1g,exec,nosuid,nodev' : '/tmp:rw,size=1g,noexec,nosuid,nodev',
    ...(loosen.caps ? [] : ['--cap-drop', 'all']), '--security-opt', 'no-new-privileges',
    '--pids-limit', loosen.pids ? '2000' : '256',
    ...(loosen.memory ? [] : ['--memory', memory, '--memory-swap', memory]),
    '--http-proxy=false', '--log-driver', 'none', '--pull', 'never', '--timeout', String(timeout),
    ...(WIN ? [] : ['--userns', 'keep-id']), ...(loosen.user ? ['--user', loosen.user] : []),
    ...(work ? mount(work, '/work', !loosen.writable) : []), ...(input ? mount(input, '/input', !loosen.writable) : []), ...(output ? mount(output, '/output', false) : []),
    ...(loosen.extra ?? []),
    '-e', 'HOME=/tmp', '-e', 'MPLCONFIGDIR=/tmp/mpl', '-e', 'PYTHONUTF8=1', '-e', 'PYTHONSAFEPATH=1', '-e', 'PYTHONDONTWRITEBYTECODE=1', '-e', 'PYTHONUNBUFFERED=1', '-e', 'PYTHONPATH=/opt/automate/support',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), image, ...cmd] };
}
export async function run(options) {
  const { name, args } = createArgs(options);
  const t = performance.now();
  const c = pod(args, { env: options.hostEnv });
  if (c.code !== 0) return { ...c, stage: 'create' };
  const r = await podAsync(['start', '--attach', name], { env: options.hostEnv });
  const ins = pod(['inspect', name, '--format', '{{.State.ExitCode}} {{.State.OOMKilled}}']);
  const logs = options.logs ? pod(['logs', name]) : null;
  const rm = pod(['rm', '--force', '--ignore', name]);
  return { ...r, createMs: c.ms, totalMs: Math.round(performance.now() - t), inspect: ins.out, logs, rm: rm.code };
}
