// Serves any app file the way the app does, for the browser tests of the frame
// (FEAT-125 TASK-001). Test code only.
//
// Run as a process: `node --import tsx app-frame-server.ts`. It prints one line
// `APP_FRAME {"base":"http://…"}` when ready and stops when its input closes.
//
//   POST /files            keep the posted HTML, and answer its id
//   GET  /host/:id         a page that frames it, listens for the hello, and plays the other side of the channel
//   GET  /file/:id         the file, through the real document builder and headers
//   ?bare=1                both without the two policies that close the ways out, as a check on the check
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { APP_HELLO, ARTIFACT_CSP, SANDBOX_ATTRIBUTE } from '@automate/core';
import { APP_CONTENT_HEADERS, buildAppDocument, sendAppDocument } from '../../mini-apps/app-document';

const INDEX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../web/index.html');
const POLICY_TAG = /<meta http-equiv="Content-Security-Policy"[^>]*>/.exec(readFileSync(INDEX, 'utf8'))![0];
/** Keeps what the frame says in `window.heard`, and answers loads and saves from `window.stored`. */
const HOST_SCRIPT = `
  window.heard = []; window.hellos = 0; window.loads = 0; window.stored = { items: ['kept'] };
  addEventListener('message', (event) => {
    const frame = document.querySelector('iframe');
    if (event.source !== frame.contentWindow || event.origin !== 'null' || event.data !== ${JSON.stringify(APP_HELLO)}) return;
    window.hellos += 1;
    const port = event.ports[0];
    port.onmessage = ({ data }) => {
      window.heard.push(data);
      if (data.type === 'load') port.postMessage({ type: 'load_result', id: data.id, value: window.stored });
      if (data.type === 'save') { window.stored = data.value; port.postMessage({ type: 'save_result', id: data.id, result: { ok: true } }); }
    };
  });`;

const files: string[] = [];
const app = express();
app.post('/files', express.text({ type: '*/*', limit: '1mb' }), (request, response) => { response.json(files.push(String(request.body)) - 1); });
app.get('/host/:id', (request, response) => {
  const bare = request.query.bare === '1';
  response.type('html').send(`<!doctype html><head>${bare ? '' : POLICY_TAG}<script>${HOST_SCRIPT}</script></head><p id="secret">host page</p><iframe onload="window.loads += 1" sandbox="${SANDBOX_ATTRIBUTE}" referrerpolicy="no-referrer" width="900" height="500" src="/file/${request.params.id}${bare ? '?bare=1' : ''}"></iframe>`);
});
app.get('/file/:id', (request, response) => {
  const html = files[Number(request.params.id)]!;
  if (request.query.bare === '1') { response.set('Content-Security-Policy', ARTIFACT_CSP).type('html').send(buildAppDocument(html)); return; }
  response.set(APP_CONTENT_HEADERS);
  sendAppDocument(response, html);
});
app.get('/hop', (request, response) => { response.redirect(String(request.query.to)); });
const server = app.listen(0, '127.0.0.1', () => { process.stdout.write(`APP_FRAME ${JSON.stringify({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })}\n`); });
process.stdin.resume();
process.stdin.once('end', () => { server.closeAllConnections(); server.close(() => process.exit(0)); });
