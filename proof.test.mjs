// Tries whether what is said about proving the page honest is true: that a changed page is caught, and that the page kept on one's own computer never comes from the server.
// Without it, the check from outside could say "the same" of everything, and nobody would know.
//
// SCHEMATIC
//
//   run()    a real server with nobody in it             -> check.mjs must say the same of every page
//   lying()  a server in front of it that changes pages  -> check.mjs must say different
//   own-page.mjs in front of the lying server            -> the page is still the public one, and no page of the server's is passed on
//   started()  waits for each of these to begin, and stops it after its test
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compare, differs } from './check.mjs';
import { ownPage } from './own-page.mjs';
import { pages } from './page.mjs';
import { PAGE_NUMBER } from './panel/hooks/page-number.js';
import { serve } from './server.mjs';

// Given a server that has been told to start, waits until it has, sees to it that it is stopped after the test, and gives back its address.
async function started(t, server) {
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}
// Starts a real server with an empty database, and gives back its address.
async function run(t, settings = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'proof-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return started(t, serve({ file: join(dir, 'chat.db'), port: 0, ...settings }));
}
// Given the address of an honest server and a way of changing its pages, starts a server that sends them changed. The rule sent with a page is made to fit, as a clever liar would.
const lying = (t, at, change) => started(t, createServer(async (req, res) => {
  const real = await fetch(at + req.url, { headers: { host: req.headers.host, ...(req.headers.cookie && { cookie: req.headers.cookie }) }, redirect: 'manual' });
  const mine = `http://${req.headers.host}`, text = change((await real.text()).replaceAll(at, mine), req);
  const code = createHash('sha256').update(text.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '').digest('base64');
  res.writeHead(real.status, { 'Content-Type': real.headers.get('content-type'), 'Content-Security-Policy': (real.headers.get('content-security-policy') ?? '').replace(/'sha256-[^']*'/, `'sha256-${code}'`) }).end(text);
}).listen(0, '127.0.0.1'));

test('an honest server is found the same on every page, whether or not strangers may ask to join', async (t) => {
  for (const requests of [false, true]) {
    const found = await compare(await run(t, { requests }));
    assert.equal(found.length, 6);
    assert.deepEqual(found.filter((f) => !f.same), []);
  }
});

test('one changed letter in a page is caught, and the line is named', async (t) => {
  const at = await run(t), lie = await lying(t, at, (text) => text.replace('It is locked on your device', 'It is l0cked on your device'));
  const found = await compare(lie), chats = found.find((f) => f.name === 'the chat page');
  assert.equal(chats.same, false);
  assert.ok(pages().page.split('\n')[chats.line - 1].includes('It is locked on your device'));
});

test('a server that sends an honest page to a program and another to a browser is caught', async (t) => {
  const lie = await lying(t, await run(t), (text, req) => (/Mozilla/.test(req.headers['user-agent']) ? text.replace('</script>', ';0</script>') : text));
  const found = await compare(lie);
  assert.deepEqual(found.filter((f) => f.as === 'a program').map((f) => f.same), [true, true, true]);
  assert.deepEqual(found.filter((f) => f.as === 'a browser').map((f) => f.same), [false, false, false]);
});

test('a page left whole with a weaker rule is caught', async (t) => {
  const at = await run(t), { page } = pages();
  const lie = await started(t, createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "script-src 'unsafe-inline'" }).end(page.replaceAll('__ORIGIN__', `http://${req.headers.host}`))).listen(0, '127.0.0.1'));
  assert.ok((await compare(at)).every((f) => f.same));
  assert.equal((await compare(lie))[0].same, false);
});

test('the first line that differs is found, also when lines were only added or taken away', () => {
  assert.deepEqual([differs('a\nb', 'a\nb'), differs('a\nx', 'a\nb'), differs('a\nb\nc', 'a\nb'), differs('a', 'a\nb')], [0, 2, 3, 2]);
});

test('the number that goes with the panel is the number of the page the server sends', async (t) => {
  const at = await run(t), sent = await (await fetch(`${at}/chats`)).text();
  assert.equal(createHash('sha256').update(sent.replaceAll(at, '__ORIGIN__')).digest('hex'), PAGE_NUMBER, 'The page has changed. Make the number again: see panel/hooks/page-number.js');
});

test('the page from one’s own computer is the public one, even when the server would send another', async (t) => {
  const lie = await lying(t, await run(t), (text) => text.replace('</script>', ';stolen()</script>')), mine = await started(t, ownPage(lie, 0));
  assert.ok((await (await fetch(`${lie}/chats`)).text()).includes('stolen()'));
  for (const path of ['/chats', '/i/abc', '/in/abc']) assert.equal(await (await fetch(mine + path)).text(), pages().page.replaceAll('__ORIGIN__', lie));
  // What the server says to /api is passed on. A page it sends there, or under /k/, is not.
  assert.deepEqual([(await fetch(`${mine}/api/state`)).status, (await fetch(`${mine}/images/share.png`)).status], [401, 404]);
  const html = await started(t, createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end('<script>stolen()</script>')).listen(0, '127.0.0.1')), other = await started(t, ownPage(html, 0));
  for (const path of ['/k/abc', '/api/state']) { const res = await fetch(other + path); assert.deepEqual([await res.text(), res.headers.get('content-type')], ['', 'text/plain']); }
});

test('the page on one’s own computer answers only to its own address', async (t) => {
  const mine = await started(t, ownPage('http://127.0.0.1:9', 0));
  assert.equal((await fetch(mine.replace('127.0.0.1', 'localhost') + '/chats').catch(() => ({ status: 403 }))).status, 403);
  assert.deepEqual(await (await fetch(`${mine}/api/state`)).json(), { error: 'The chat server cannot be reached.' });
});

test('only GET and POST do anything', async (t) => {
  const at = await run(t);
  for (const method of ['DELETE', 'PUT', 'PATCH']) assert.equal((await fetch(`${at}/api/state`, { method })).status, 405);
});

test('the start page locks its example with the same code as the chats, and sees through it in the same way', () => {
  const { page, home } = pages(), client = readFileSync(new URL('./client.mjs', import.meta.url), 'utf8').replaceAll(/^export /gm, '');
  for (const sent of [page, home]) assert.ok(sent.includes(client), 'the whole of client.mjs');
  for (const name of ['pressed', 'thin', 'eye', 'seeLine', 'codeOfPage']) assert.equal(home.split(`function ${name}(`).length, 2, `${name}, once`);
  assert.ok(!home.includes('/*SEE*/') && !home.includes('//SEE\n'), 'the marks were filled in');
});
