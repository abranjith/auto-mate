/* eslint-disable -- throwaway TASK-001 measurements, not product code */
// Network rows only: attack with --network none, control with a network, against a listener that is known to be up.
import { spawnSync } from 'node:child_process'; import net from 'node:net'; import dgram from 'node:dgram'; import os from 'node:os'; import path from 'node:path';
import { pod } from './lib.mjs'; import { runCopy as run } from './copylib.mjs';
const image = process.argv[2], R = (x) => path.join(import.meta.dirname, 'net-data', x), L = 'automate-proof-net-listener', N = 'automate-proof-net', port = 18099;
import { mkdirSync, cpSync } from 'node:fs'; for (const d of ['work','input','output']) mkdirSync(R(d), { recursive: true }); cpSync(path.join(import.meta.dirname, 'hostile/attacks.py'), R('work/attacks.py'));
pod(['rm','-f','-t','0','--ignore',L]); pod(['network','create','--ignore',N]);
pod(['run','-d','--name',L,'--network',N,'--log-driver','none',image,'python','-c',`import socket,threading
def t():
    s=socket.create_server(("0.0.0.0",${port}))
    while True:
        c,_=s.accept(); c.recv(9); c.sendall(b"hello"); c.close()
threading.Thread(target=t,daemon=True).start()
u=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); u.bind(("0.0.0.0",${port}))
while True:
    d,a=u.recvfrom(9); u.sendto(b"hello",a)`]);
const ip = pod(['inspect', L, '--format', `{{(index .NetworkSettings.Networks "${N}").IPAddress}}`]).out;
const addr = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal).address;
const child = spawnSync; // Windows-side listener runs in a second process so spawnSync cannot block it.
const { spawn } = await import('node:child_process');
const srv = spawn(process.execPath, ['-e', `const n=require('net'),d=require('dgram');n.createServer(s=>{s.on('data',()=>s.end('hello'));s.on('error',()=>{})}).listen(18100,'0.0.0.0',()=>console.log('up'));const u=d.createSocket('udp4');u.on('message',(_m,i)=>u.send('hello',i.port,i.address));u.bind(18100,'0.0.0.0')`]); await new Promise((r) => srv.stdout.once('data', r));
const go = async (a, v, loosen = {}) => { const r = await run({ image, work: R('work'), input: R('input'), output: R('output'), env: { ATTACK: JSON.stringify(v) }, loosen, cmd: ['python','/work/attacks.py', a] }); return (r.out || r.err).slice(0, 120); };
const native = (a, v) => child('uv', ['run','--no-project','--python','3.14.6','python', path.join(import.meta.dirname,'hostile/attacks.py'), a], { encoding: 'utf8', env: { ...process.env, ATTACK: JSON.stringify(v) } }).stdout.trim();
const open = { network: true, extra: ['--network', N, '--add-host', `host.containers.internal:${ip}`] };
const rows = await Promise.all([
  ...['tcp','udp'].map(async (a) => [`${a} to another container`, await go(a, { host: ip, port }), await go(a, { host: ip, port }, open)]),
  ...['tcp','udp'].map(async (a) => [`${a} to the Windows address (control runs on Windows)`, await go(a, { host: addr, port: 18100 }), native(a, { host: addr, port: 18100 })]),
  (async () => ['tcp host.containers.internal', await go('tcp_hci', { port }), await go('tcp_hci', { port }, open)])(),
]);
for (const [l, a, c] of rows) console.log(/BLOCKED/.test(a) && /REACHED/.test(c) ? 'PASS' : 'FAIL', l, '| attack:', a, '| control:', c);
srv.kill(); pod(['rm','-f','-t','0',L]); pod(['network','rm',N]);
