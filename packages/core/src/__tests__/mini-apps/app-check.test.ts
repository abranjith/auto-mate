import { describe, expect, it } from 'vitest';
import { APP_RULES, MAX_APP_HTML_BYTES, checkAppHtml, describeAppProblem, renderAppContract, utf8ByteLength, type AppRule } from '../../index';

const page = (body: string) => `<!doctype html>\n<title>App</title>\n${body}`;
const script = (code: string) => page(`<script>${code}</script>`);
const rules = (html: string) => checkAppHtml(html).problems.map(({ rule }) => rule);

const CALCULATOR = page(`<style>:root { color-scheme: light dark } button { background: linear-gradient(#fff, #eee) }</style>
<label>Bill <input id="bill" inputmode="decimal"></label> <label>Tip <input id="tip" value="15"></label> <button type="button" id="go">Work it out</button> <output id="out"></output>
<script>document.getElementById('go').addEventListener('click', () => { const bill = Number(document.getElementById('bill').value); document.getElementById('out').textContent = (bill * 0.15).toFixed(2); });</script>`);
const CHECKLIST = page(`<ul></ul><script>
  let items = [];
  const draw = () => { document.querySelector('ul').innerHTML = ''; for (const item of items) { const row = document.createElement('li'); row.textContent = item; document.querySelector('ul').append(row); } };
  automate.load().then((saved) => { items = Array.isArray(saved?.items) ? saved.items : []; draw(); });
  const add = async (item) => { items.push(item); draw(); const result = await automate.save({ items }); if (!result.ok) document.title = result.reason; };
</script>`);
const DRAWING = page('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><defs><linearGradient id="g"/></defs><rect fill="url(#g)" width="9" height="9"/><use href="#g"/></svg>');
const GAME = page('<canvas></canvas><script>const c = document.querySelector("canvas").getContext("2d"); let x = 0; const step = () => { x += 1; c.fillRect(x, 0, 4, 4); if (x < 900) requestAnimationFrame(step); }; requestAnimationFrame(step); setTimeout(() => { x = 0; }, 500);</script>');

describe('checkAppHtml: files that pass', () => {
  it.each([['a calculator', CALCULATOR], ['a checklist that saves', CHECKLIST], ['an inline drawing', DRAWING], ['a canvas game', GAME]])('%s', (_, html) => expect(checkAppHtml(html)).toEqual({ ok: true, problems: [] }));

  it.each([
    ['prefetch(', script('const prefetch = () => 1; prefetch();')],
    ['showPrompt(', script('function showPrompt() {} showPrompt("name");')],
    ['a variable called location', script("const location = 'Paris'; location.replace('P', 'p');")],
    ['a link inside the page', page('<a href="#top">Top</a>')],
    ['a gradient', page('<style>rect { fill: url(#gradient) }</style>')],
    ['a data picture, a blob, and an empty source', page('<img src="data:image/png;base64,AA=="><img src=""><img srcset="data:image/png;base64,AA== 2x"><script>document.images[0].src = "blob:null/1"</script>')],
    ['a style picture inside the file', page("<style>p { background: url( 'data:image/png;base64,AA==' ) }</style>")],
    ["the app's own function called confirm", script('function confirm(text) { return text; } confirm("ok");')],
    ['a method with the name of a pop-up or a request', script('dialog.confirm("a"); cache.fetch(1); game.location.href = 1;')],
    ['reading the address', script('if (window.location.hash === "#a" || location.href == "b") document.title = "x";')],
    ['words on the page', page('<p>You can fetch( or alert( here, and keep it in localStorage. An eval( is fine too.</p>')],
    ['words in a comment', page('<!-- <iframe src="https://example.test"> <form> -->')],
    ['a comparison', script('if (i <form && j> 2) document.title = "x";')],
    ['data in the page', page('<script type="application/json">{"note":"fetch( eval("}</script>')],
    ['a textarea that holds markup', page('<textarea><form></textarea>')],
    ['whitespace and capitals before the page', `\n  <!DOCTYPE HTML>\n<p>Hi</p>`],
  ])('does not refuse %s', (_, html) => expect(rules(html)).toEqual([]));
});

const BROKEN: readonly (readonly [AppRule, string, string])[] = [
  ['not_a_page', 'no doctype', '<html><p>Hi</p></html>'],
  ['not_a_page', 'nothing after the doctype', '<!doctype html>\n  '],
  ['not_a_page', 'an empty text', ''],
  ['not_a_page', 'an old doctype', '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" ""><p>Hi</p>'],
  ['outside_file', 'a link element', page('<link rel="stylesheet" href="x.css">')],
  ['outside_file', 'a script from elsewhere', page('<script src="https://cdn.test/a.js"></script>')],
  ['outside_file', 'a picture from elsewhere', page('<img src="https://example.test/a.png">')],
  ['outside_file', 'uppercase, no quotes', page('<IMG SRC=https://example.test/a.png>')],
  ['outside_file', 'single quotes and a line break inside the tag', page("<img\n  alt='a > b'\n  src='photo.png'>")],
  ['outside_file', 'a srcset', page('<img srcset="data:image/png;base64,AA== 1x, https://example.test/b.png 2x">')],
  ['outside_file', 'a poster', page('<video poster="p.png"></video>')],
  ['outside_file', 'a picture inside a drawing', page('<svg><image href="https://example.test/a.png"/></svg>')],
  ['outside_file', 'a style import', page('<style>@import "a.css";</style>')],
  ['outside_file', 'a style picture', page('<style>p { background: url("https://example.test/a.png") }</style>')],
  ['outside_file', 'a style attribute', page('<p style="background: url(a.png)">x</p>')],
  ['outside_file', 'a module import', page('<script type="module">import { a } from "https://cdn.test/a.js";</script>')],
  ['outside_file', 'a default import', page('<script type="module">import a from "./a.js";</script>')],
  ['outside_file', 'an import when needed', script('import("./a.js")')],
  ['embedded_page', 'a frame', page('<iframe srcdoc="x"></iframe>')],
  ['embedded_page', 'an object', page('<object data="a.pdf"></object>')],
  ['embedded_page', 'an embed', page('<embed src="a.pdf">')],
  ['embedded_page', 'a base address', page('<base href="https://example.test/">')],
  ['embedded_page', 'a refresh', page('<meta http-equiv="Refresh" content="0;url=https://example.test">')],
  ['embedded_page', 'a frame the script writes', script('document.body.innerHTML = "<iframe src=x>"')],
  ['embedded_page', 'a frame the script creates', script("document.createElement('iframe')")],
  ['network', 'fetch', script('fetch("/a")')],
  ['network', 'window.fetch', script('window.fetch("/a")')],
  ['network', 'XMLHttpRequest', script('new XMLHttpRequest()')],
  ['network', 'WebSocket', script('new WebSocket("ws://x")')],
  ['network', 'EventSource', script('new EventSource("/a")')],
  ['network', 'sendBeacon', script('navigator.sendBeacon("/a")')],
  ['network', 'RTCPeerConnection', script('new RTCPeerConnection()')],
  ['leaves_page', 'a link to an address', page('<a href="https://example.test">x</a>')],
  ['leaves_page', 'a link to another file', page('<a href=help.html>x</a>')],
  ['leaves_page', 'window.open', script('window.open("https://example.test")')],
  ['leaves_page', 'setting window.location', script('window.location = "https://example.test"')],
  ['leaves_page', 'setting document.location', script('document.location = "/a"')],
  ['leaves_page', 'setting location.href', script('location.href = "/a"')],
  ['leaves_page', 'location.assign', script('location.assign("/a")')],
  ['leaves_page', 'location.replace', script('window.location.replace("/a")')],
  ['browser_storage', 'localStorage', script('localStorage.setItem("a", 1)')],
  ['browser_storage', 'sessionStorage', script('window.sessionStorage.a')],
  ['browser_storage', 'indexedDB', script('indexedDB.open("a")')],
  ['browser_storage', 'cookies', script('document.cookie = "a=1"')],
  ['builds_code', 'eval', script('eval("1")')],
  ['builds_code', 'new Function', script('new Function("return 1")')],
  ['builds_code', 'text for setTimeout', script('setTimeout("go()", 10)')],
  ['builds_code', 'text for setInterval', script('setInterval(`go()`, 10)')],
  ['form_or_dialog', 'a form', page('<FORM onsubmit="go()"></FORM>')],
  ['form_or_dialog', 'a form the script writes', script('box.innerHTML = `<form class="a">`')],
  ['form_or_dialog', 'alert', script('alert("Done")')],
  ['form_or_dialog', 'confirm in a click handler', page('<button onclick="if (confirm(1)) go()">x</button>')],
  ['form_or_dialog', 'window.prompt', script('function prompt() {} window.prompt("Name")')],
];

describe('checkAppHtml: files that are refused', () => {
  it.each(BROKEN)('%s: %s', (rule, _, html) => {
    const result = checkAppHtml(html);
    expect(result.ok).toBe(false);
    expect(result.problems.map((problem) => problem.rule)).toEqual([rule]);
  });

  it('counts each rule and reports them in one order', () => {
    const html = `<form></form><p>x</p><img src="a.png"><img src="b.png"><script>alert(1); alert(2); eval("3"); localStorage.a; fetch("x")</script><iframe></iframe><a href="x">x</a>`;
    expect(checkAppHtml(html).problems).toEqual([
      { rule: 'not_a_page', count: 1 }, { rule: 'outside_file', count: 2 }, { rule: 'embedded_page', count: 1 }, { rule: 'network', count: 1 }, { rule: 'leaves_page', count: 1 },
      { rule: 'browser_storage', count: 1 }, { rule: 'builds_code', count: 1 }, { rule: 'form_or_dialog', count: 3 },
    ]);
  });

  it('measures the size in bytes: exactly the limit passes, and one byte more does not', () => {
    const start = page('<p>'), fill = MAX_APP_HTML_BYTES - utf8ByteLength(start);
    const exact = start + 'é'.repeat(Math.floor(fill / 2)) + 'x'.repeat(fill % 2);
    expect(utf8ByteLength(exact)).toBe(MAX_APP_HTML_BYTES);
    expect(checkAppHtml(exact).ok).toBe(true);
    expect(checkAppHtml(`${exact}x`)).toEqual({ ok: false, problems: [{ rule: 'too_large', count: 1 }] });
  });

  it('keeps its place after letters whose lowercase form is longer', () => expect(rules(page(`<p>${'İ'.repeat(50)}</p><script>alert(1)</script><p>x</p>`))).toEqual(['form_or_dialog']));
});

describe('checkAppHtml: time', () => {
  // A pattern that retried every start would need billions of steps here, so this limit only tells the two apart.
  it.each([['<script '], ['<a '], ['<a href="'], ["<img src='"], ['<!--'], ['import '], ['url('], ['<style>@import '], ['a '], ['window.location ']])('reads 256 KB of %j in one pass', (piece) => {
    const html = page(`<script>${piece}</script>`.repeat(1) + piece.repeat(Math.floor((MAX_APP_HTML_BYTES - 100) / piece.length)));
    checkAppHtml(html);
    checkAppHtml(script(piece.repeat(Math.floor((MAX_APP_HTML_BYTES - 100) / piece.length))));
  }, 2_000);
});

describe('the instructions for the AI', () => {
  const contract = renderAppContract({ attemptLimit: 3, existing: false });
  it.each(APP_RULES)('include the fix for %s', (rule) => expect(contract).toContain(describeAppProblem(rule)));
  it.each([['automate.load()'], ['automate.save(value)'], ['too_large, unavailable, conflict, too_many, or failed'], ['512 KB'], ['earlier version'], ['usable when saving is unavailable'], ['keyboard'], ['label'], ['320 pixels'], ['prefers-color-scheme'], ['No loop runs without end'], ['at most 3 files'], ['answer in words and do not call submit_app']])('mention %s', (text) => expect(contract).toContain(text));
  it('speak of the current file only when an app is being changed', () => {
    expect(contract).not.toContain('CURRENT APP FILE');
    expect(renderAppContract({ attemptLimit: 1, existing: true })).toMatch(/CURRENT APP FILE[\s\S]*whole file again[\s\S]*at most 1 file\./);
  });
});
