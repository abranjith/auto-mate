/* eslint-disable -- throwaway TASK-001 measurements, not product code */
import { mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs'; import path from 'node:path'; import { runCopy } from './copylib.mjs'; import { pod } from './lib.mjs';
const image = process.argv[2], M = 1e6;
async function job(label, code, o, check) {
  const root = path.join(import.meta.dirname, 'lc ' + label.replace(/\W/g, '-') + ' é'); rmSync(root, { recursive: true, force: true }); const d = {}; for (const x of ['work','input','output']) { d[x] = path.join(root, x); mkdirSync(d[x], { recursive: true }); }
  writeFileSync(path.join(d.work, 's.py'), code); writeFileSync(path.join(d.input, 'données 数据.csv'), 'a\n1\n');
  const r = await runCopy({ image, ...d, cmd: ['python','/work/s.py'], ...o }); const host = readdirSync(d.output); rmSync(root, { recursive: true, force: true });
  console.log(check(r, host) ? 'PASS' : 'FAIL', label, JSON.stringify({ code: r.code, inspect: r.inspect, breaches: r.breaches, got: r.got?.length, skipped: r.skipped, host: host.length, cerr: r.cerr?.slice(0, 200), err: r.err?.slice(-120), ms: r.T?.run }));
}
const L = { limits: { file: 5 * M, total: 12 * M, files: 20, interval: 0.25 } }, slow = '\nimport time; time.sleep(30)';
let killMs;
await Promise.all([
  job('control normal', 'import os\nn=os.listdir("/input")[0]\nos.makedirs("/output/sub")\nopen("/output/sub/résultat.txt","w").write(open("/input/"+n).read())', L, (r, h) => r.code === 0 && r.got[0] === 'sub/résultat.txt' && h.length === 1),
  job('file too big', 'open("/output/a","wb").write(b"x"*6000000)' + slow, L, (r, h) => r.breaches[0] === 'output_bytes' && h.length === 0 && r.T.run < 15000),
  job('total too big', 'for i in range(4): open(f"/output/{i}","wb").write(b"x"*4000000)' + slow, L, (r, h) => r.breaches[0] === 'output_bytes' && h.length === 0 && r.T.run < 15000),
  job('too many files', 'for i in range(30): open(f"/output/{i}","w").write("x")' + slow, L, (r, h) => r.breaches[0] === 'output_files' && h.length === 0 && r.T.run < 15000),
  job('breach then exit at once', 'open("/output/a","wb").write(b"x"*6000000)', L, (r, h) => r.breaches[0] === 'output_bytes' && h.length === 0),
  job('links and pipes', 'import os\nos.symlink("/etc/passwd","/output/link")\nos.symlink("/","/output/rootdir")\nos.mkfifo("/output/pipe")\nopen("/output/ok","w").write("x")', L, (r, h) => r.code === 0 && h.length === 1 && r.skipped.length === 3),
  job('memory', 'b=bytearray(1024**3)', { memory: '512m' }, (r) => /true/.test(r.inspect)),
  job('kill with child', 'import signal,subprocess,sys,time\nsignal.signal(signal.SIGTERM,signal.SIG_IGN)\nsubprocess.Popen([sys.executable,"-c","import time;time.sleep(99)"])\nprint("up",flush=True)\ntime.sleep(99)', { onSpawn: (c, name) => c.stdout.once('data', () => { const t = performance.now(); pod(['kill', name]); c.on('close', () => killMs = Math.round(performance.now() - t)); }) }, (r) => r.code === 137 && killMs < 10000),
]);
console.log('kill took', killMs, 'ms');
