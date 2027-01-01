/* eslint-disable -- throwaway TASK-001 measurements, not product code */
import { createArgs, pod, podAsync } from './lib.mjs'; import path from 'node:path';
const d = ['work','input','output'].map((x) => path.join(import.meta.dirname, 'contain-data/run', x));
for (const rmArgs of [['rm','--force','--ignore'], ['rm','--force','--ignore','--time','0']]) {
  const { name, args } = createArgs({ image: process.argv[2], work: d[0], input: d[1], output: d[2], cmd: ['python','-c','import signal,time\nsignal.signal(signal.SIGTERM,signal.SIG_IGN)\nprint("up",flush=True)\ntime.sleep(300)'] });
  pod(args); let up; const ready = new Promise((r) => up = r); const s = podAsync(['start','--attach',name], { onSpawn: (c) => c.stdout.once('data', up) }); await ready;
  const t = performance.now(), L = []; const mark = (n) => L.push(`${n} ${Math.round(performance.now() - t)}`);
  pod(['kill', name]); mark('killed'); await s; mark('client closed'); pod(['inspect', name, '--format', '{{.State.OOMKilled}}']); mark('inspected'); pod([...rmArgs, name]); mark('removed');
  console.log(rmArgs.join(' '), '->', L.join(', '), 'ms');
}
