/* eslint-disable -- throwaway TASK-001 measurements, not product code */
import { spawn } from 'node:child_process'; import { randomBytes } from 'node:crypto'; import { once } from 'node:events';
import { readdirSync, statSync, createReadStream, mkdirSync, createWriteStream } from 'node:fs'; import path from 'node:path';
import { createArgs, pod, podAsync, PODMAN, CONN } from './lib.mjs';
const list = (d, p = '') => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? list(path.join(d, e.name), p + e.name + '/') : e.isFile() ? [p + e.name] : []);
const vol = (v, dst, ro) => ['--mount', `type=volume,src=${v},dst=${dst}${ro ? ',ro' : ''}`];
/** Courier + job. The job container has volumes only. `loosen` is for the controls. */
export async function runCopy(o) {
  const id = 'ap-' + randomBytes(4).toString('hex'), V = ['work','input','output'].map((x) => `${id}-${x}`), T = {}, t0 = performance.now(); let t = t0; const mark = (n) => { T[n] = Math.round(performance.now() - t); t = performance.now(); };
  const C = `${id}-courier`, limits = { file: 200e6, total: 500e6, files: 200, interval: 0.25, ...o.limits };
  const base = ['--label','automate=proof','--network','none','--read-only','--read-only-tmpfs=false','--cap-drop','all','--security-opt','no-new-privileges','--pids-limit','32','--memory','256m','--memory-swap','256m','--http-proxy=false','--log-driver','none','--pull','never'];
  const cc = await podAsync(['create','-i','--name',C,...base,...vol(V[0],'/work'),...vol(V[1],'/input'),...vol(V[2],'/output',true),'-e',`COURIER_LIMITS=${JSON.stringify(limits)}`,o.image,'python','-I','/opt/automate/courier.py']);
  if (cc.code) return { code: cc.code, err: cc.err, out: '' };
  const jobArgs = createArgs({ ...o, name: `${id}-job`, work: null, input: null, output: null, loosen: { ...o.loosen, extra: [...vol(V[0],'/work',!o.loosen?.writable),...vol(V[1],'/input',!o.loosen?.writable),...vol(V[2],'/output'),...(o.loosen?.extra ?? [])] } });
  mark('create courier');
  const c = spawn(PODMAN, [...CONN,'start','--attach','--interactive',C], { windowsHide: true }); let cerr = ''; c.stderr.on('data', (d) => cerr += d); c.stdin.on('error', () => {});
  let buf = Buffer.alloc(0), file = null, left = 0; const got = [], skipped = [], breaches = []; let ready, done; const isReady = new Promise((r) => ready = r), isDone = new Promise((r) => done = r);
  c.stdout.on('data', (d) => { buf = Buffer.concat([buf, d]); for (;;) {
    if (file) { const n = Math.min(left, buf.length); file.write(buf.subarray(0, n)); buf = buf.subarray(n); left -= n; if (left) return; file.end(); file = null; continue; }
    const i = buf.indexOf(10); if (i < 0) return; const h = JSON.parse(buf.subarray(0, i)); buf = buf.subarray(i + 1);
    if (h.ready) ready(); else if (h.breach) { breaches.push(h.breach); pod(['kill', jobArgs.name]); } else if (h.skipped) skipped.push(h.skipped); else if (h.end) done();
    else { const target = path.join(o.output, h.path); mkdirSync(path.dirname(target), { recursive: true }); got.push(h.path); file = createWriteStream(target); left = h.size; if (!left) { file.end(); file = null; } } } });
  c.on('close', () => { ready(); done(); });
  const put = async (b) => { if (!c.stdin.write(b)) await once(c.stdin, 'drain'); };
  for (const [root, dir] of [['/work', o.work], ['/input', o.input]]) for (const p of list(dir)) { await put(JSON.stringify({ root, path: p, size: statSync(path.join(dir, p)).size }) + '\n'); for await (const b of createReadStream(path.join(dir, p), { highWaterMark: 1 << 20 })) await put(b); }
  await put('{"end":true}\n'); const jc = podAsync(jobArgs.args, { env: o.hostEnv }); await isReady; const j = await jc; mark('files in');
  const r = j.code ? j : await podAsync(['start','--attach',jobArgs.name], { env: o.hostEnv, onSpawn: o.onSpawn && ((x) => o.onSpawn(x, jobArgs.name)) }); mark('run');
  const ins = pod(['inspect', jobArgs.name, '--format', '{{.State.ExitCode}} {{.State.OOMKilled}}']).out; await podAsync(['rm','-f','-t','0','--ignore',jobArgs.name]); mark('inspect, remove job');
  c.stdin.write('\n'); await isDone; mark('files out');
  const rm = await podAsync(['rm','-f','-t','0','--ignore',C]); const vr = await podAsync(['volume','rm','-f',...V]); mark('clean up');
  return { ...r, inspect: ins, got, skipped, breaches, cerr, T, rm: rm.code || vr.code, totalMs: Math.round(performance.now() - t0) };
}
