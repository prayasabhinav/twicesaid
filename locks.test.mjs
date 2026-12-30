// What the server can and cannot know. Each of these would fail if a name, a message or a key reached it in a form that can be read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { locksFor, newKey, open, pairWith, seal } from './client.mjs';

const here = import.meta.dirname;

// A server in a process of its own, so that all it prints is caught, with every request to it kept as it arrived.
async function run(t, settings = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'twicesaid-locks-')), file = join(dir, 'a.db'), port = 20000 + Math.floor(Math.random() * 20000);
  const process_ = spawn(process.execPath, ['server.mjs'], { cwd: here, env: { ...process.env, CHAT_DB: file, PORT: port, ...settings } });
  const seen = { log: '', sent: '' };
  for (const out of [process_.stdout, process_.stderr]) out.on('data', (d) => (seen.log += d));
  t.after(() => process_.kill());
  while (!/\/k\/[\w-]+/.test(seen.log)) await new Promise((r) => setTimeout(r, 50));
  const at = `http://127.0.0.1:${port}`;
  const person = (key, own = null) => {
    const who = { key, own };
    who.raw = async (path, data) => {
      seen.sent += `${path} ${JSON.stringify(data)}\n`;
      const res = await fetch(`${at}/api/${path}`, { method: data ? 'POST' : 'GET', headers: { Cookie: `key=${who.key}`, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) });
      const out = await res.json();
      if (!res.ok) throw Object.assign(new Error(out.error), { status: res.status });
      return out;
    };
    who.call = locksFor(who.raw, own, (key) => (who.own = key));
    return who;
  };
  const fromLink = (link) => person(...link.slice(3).split('#'));
  const stored = () => readdirSync(dir).map((f) => readFileSync(join(dir, f), 'latin1')).join('\n');
  return { at, dir, file, seen, person, fromLink, stored, first: person(/\/k\/([\w-]+)/.exec(seen.log)[1]) };
}

test('words written as a message, a draft, a question, a name and a chat are nowhere on the server', async (t) => {
  const { first, person, fromLink, stored, seen, dir } = await run(t);
  const secret = ['okra-under-the-bridge', 'draft-about-monsoon', 'question-on-turmeric', 'Zubeida', 'Farhad', 'Hidden orchard', 'said-to-the-ai', 'pasted-turn-answer'];
  await first.call('me', { name: secret[3] });
  const { chatId, path } = await first.call('chats', { name: secret[5], people: 5 });
  const guest = person('none');
  const { ownLink } = await guest.call(`invite/${path.slice(3)}`, { name: secret[4] });
  const farhad = fromLink(ownLink);
  await first.call(`chats/${chatId}/messages`, { text: secret[0] });
  await farhad.call(`chats/${chatId}/drafts`, { text: secret[1], asked: secret[2] });
  const { id } = await farhad.call(`chats/${chatId}/drafts`, { turns: [{ asked: secret[6], answer: secret[7] }] });
  await farhad.call(`messages/${id}/send`, {});
  await first.call(`chats/${chatId}/asking`, { on: true });
  const { path: ai } = await first.call('connector', {});
  await first.call('panel-code', {});

  // They are there for the people whose they are.
  const page = JSON.stringify(await first.call('state'));
  for (const word of [secret[0], secret[4], secret[5], secret[6], secret[7]]) assert.ok(page.includes(word), word);
  assert.ok(!page.includes(secret[1]), 'an unsent draft is its writer’s alone');
  assert.ok(JSON.stringify(await farhad.call('state')).includes(secret[1]));

  assert.ok(existsSync(join(dir, 'a.db-wal')), 'the newest changes are in a file of their own, which is searched too');
  const chatKey = path.split('#')[1], keys = [first.own, farhad.own, chatKey, ai.split('#')[1]];
  const messageId = (await first.raw('state')).chats[0].messages[0].id;
  for (const [name, text] of Object.entries({ database: stored(), log: seen.log, requests: seen.sent })) {
    for (const word of [...secret, ...keys]) assert.ok(!text.includes(word), `${name}: ${word}`);
    if (name !== 'log') assert.ok(text.includes(messageId), `${name} was searched as written`);   // so that finding nothing means something
  }
});

test('nothing opens with another key, with a byte changed, or in another place; and the same words are never locked the same', async () => {
  const key = newKey(), about = ['message', 'chat', 'id', 'asha', 0, 0], one = await seal(key, about, { text: 'hello' });
  assert.deepEqual(await open(key, about, one), { text: 'hello' });
  await assert.rejects(open(newKey(), about, one));
  const bytes = Buffer.from(one, 'base64url');
  for (const at of [0, 11, 12, 100, bytes.length - 17, bytes.length - 1]) {
    const bent = Buffer.from(bytes);
    bent[at] ^= 1;
    await assert.rejects(open(key, about, bent.toString('base64url')), `byte ${at}`);
  }
  for (let i = 0; i < about.length; i++) await assert.rejects(open(key, about.with(i, about[i] === 0 ? 1 : 'other'), one), `place ${i}`);
  assert.notEqual(one, await seal(key, about, { text: 'hello' }));
  assert.equal(one.length, (await seal(key, about, { text: 'a rather longer message than hello' })).length, 'the size tells the length only roughly');
});

test('another program opens what this one locked, and the other way', async (t) => {
  try { execFileSync('python3', ['-c', 'import cryptography'], { stdio: 'ignore' }); } catch { return t.skip('Python with its cryptography package is not installed'); }
  const key = newKey(), about = ['draft', 'c', 'm'], words = 'बीज सूखे रखें';
  const python = (code, ...args) => execFileSync('python3', ['-c', `
import sys, os, json, base64
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
d = lambda s: base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))
box, about = AESGCM(d(sys.argv[1])), sys.argv[2].encode()
${code}`, key, JSON.stringify(['twicesaid 1', ...about]), ...args]).toString().trim();
  assert.equal(python('w = d(sys.argv[3]); print(json.dumps(json.loads(box.decrypt(w[:12], w[12:], about))))', await seal(key, about, words)), JSON.stringify(words).replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
  const theirs = python('n = os.urandom(12); print(base64.urlsafe_b64encode(n + box.encrypt(n, json.dumps("from python").encode(), about)).decode().rstrip("="))');
  assert.equal(await open(key, about, theirs), 'from python');
});

test('a server that moves things about is found out: a message put under another name does not open', async (t) => {
  const { first, person, fromLink, file } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  const ravi = fromLink((await person('none').call(`invite/${path.slice(3)}`, { name: 'Ravi' })).ownLink);
  await first.call(`chats/${chatId}/messages`, { text: 'I said this' });
  const shown = async () => (await ravi.call('state')).chats[0].messages[0].text;
  assert.equal(await shown(), 'I said this');
  const db = new DatabaseSync(file);
  db.prepare('UPDATE message SET by_claude = 1').run();
  assert.match(await shown(), /could not be opened/);
  db.close();
});

test('unlocked words are refused by the server', async (t) => {
  const { first } = await run(t);
  await assert.rejects(first.raw('me', { name: 'Asha' }), /not locked/);
  await first.call('me', { name: 'Asha' });
  const { chatId } = await first.call('chats', { name: 'Seeds' });
  await assert.rejects(first.raw(`chats/${chatId}/messages`, { id: 'abcdefghijkl', sealed: 'plain words' }), /not locked/);
  await assert.rejects(first.raw(`chats/${chatId}/messages`, { text: 'plain words' }));
});

test('without the key nothing opens, and somebody who has lost it can go on without the old chats', async (t) => {
  const { first, person, fromLink } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  const ravi = fromLink((await person('none').call(`invite/${path.slice(3)}`, { name: 'Ravi' })).ownLink);
  await ravi.call(`chats/${chatId}/messages`, { text: 'still here' });
  const keyless = person(ravi.key);
  await assert.rejects(keyless.call('state'), { status: 'locked' });
  await assert.rejects(person(ravi.key, newKey()).call('state'), { status: 'locked' });
  await keyless.call('afresh', { name: 'Ravi' });
  assert.deepEqual((await keyless.call('state')).chats, []);
  assert.equal((await first.call('state')).chats[0].messages[0].text, 'still here');
  await assert.rejects(ravi.call('state'), { status: 'locked' }, 'the old key is of no more use');
  await keyless.call(`invite/${path.slice(3)}`, {});
  assert.equal((await keyless.call('state')).chats[0].name, 'Seeds');
});

test('a link with its end cut off says so, and lets nobody in', async (t) => {
  const { first, person } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { path } = await first.call('chats', { name: 'Seeds', people: 5 });
  const [token, key] = path.slice(3).split('#');
  for (const cut of [token, `${token}#${key.slice(0, 20)}`, `${token}#${newKey()}`]) await assert.rejects(person('none').call(`invite/${cut}`, { name: 'Ravi' }), /not whole/);
  assert.equal((await first.call('state')).chats[0].group.joined, 0);
});

test('a panel code is of no use without the key made for it', async (t) => {
  const { first, person } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { code } = await first.call('panel-code', {});
  await assert.rejects(pairWith(person('none').raw, `${code.split('.')[0]}.${newKey()}`));
});

test('in the browser: signed in without the key, a person is told, and can start again', async (t) => {
  let chromium;
  try { ({ chromium } = createRequire(join(execFileSync('npm', ['root', '-g']).toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so the page was not drawn'); }
  const { first, at } = await run(t);
  await first.call('me', { name: 'Asha' });
  await first.call('chats', { name: 'Seeds' });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const sent = [];
  const tab = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  tab.on('pageerror', (e) => assert.fail(e.message));
  tab.on('request', (r) => sent.push(r.url() + (r.postData() ?? '')));
  await tab.goto(`${at}/k/${first.key}`);   // the link with its end missing
  await tab.getByRole('heading', { name: 'Your chats are locked here' }).waitFor();
  if (process.env.SHOTS) await tab.screenshot({ path: join(process.env.SHOTS, 'locked.png') });
  await tab.goto(`${at}/k/${first.key}#${first.own}`);
  await tab.getByRole('heading', { name: 'Seeds' }).or(tab.getByText('Seeds')).filter({ visible: true }).first().waitFor();
  await tab.reload();   // now this browser has it
  await tab.getByText('Seeds').filter({ visible: true }).first().waitFor();
  assert.ok(!sent.join().includes(first.own), 'the browser sent the key nowhere');
  await tab.evaluate(() => localStorage.removeItem('own-key'));
  await tab.reload();
  await tab.getByRole('button', { name: 'I have lost the key' }).click();
  if (process.env.SHOTS) await tab.screenshot({ path: join(process.env.SHOTS, 'afresh.png') });
  await tab.getByLabel('Your name').fill('Asha');
  await tab.getByRole('button', { name: 'Leave them and start again' }).click();
  await tab.getByRole('heading', { name: 'Start a chat' }).waitFor();
});

test('the panel carries the same locks as the page', () => {
  assert.equal(readFileSync(join(here, 'panel/hooks/client.js'), 'utf8'), readFileSync(join(here, 'client.mjs'), 'utf8'), 'cp client.mjs panel/hooks/client.js');
});

test('the panel’s cipher and the platform’s open each other’s locks, and neither opens a changed one', async () => {
  const { gcm } = await import('./panel/hooks/noble/aes.js');
  const { webcrypto: w } = await import('node:crypto');
  for (let size = 0; size <= 1024; size += 64 + (size % 7)) {
    const [key, iv, about, words] = [32, 12, size % 50, size].map((n) => w.getRandomValues(new Uint8Array(n)));
    const at = { name: 'AES-GCM', iv, additionalData: about }, k = await w.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);
    const theirs = new Uint8Array(await w.subtle.encrypt(at, k, words)), ours = gcm(key, iv, about).encrypt(words);
    assert.deepEqual(Buffer.from(ours), Buffer.from(theirs));
    assert.deepEqual(Buffer.from(gcm(key, iv, about).decrypt(theirs)), Buffer.from(words));
    theirs[size % theirs.length] ^= 1;
    assert.throws(() => gcm(key, iv, about).decrypt(theirs));
  }
});

test('an AI’s draft can be sent in a chat that has only just been started', async () => {
  const { asha, server } = await import('./images/practice.mjs');
  const { chatId } = await asha.call('chats', { name: 'Tins', askPrompt: true });
  const draft = async (asked) => (await asha.call(`chats/${chatId}/drafts`, { text: 'Two will do.', asked })).id;
  await asha.call(`messages/${await draft('How many tins?')}/send`, {});
  await assert.rejects(asha.call(`messages/${await draft('')}/send`, {}), /asks for what you asked/);
  server.closeAllConnections();
  server.close();
});

// ---------- what the server keeps, what it knows, and where the locks stop ----------

test('what is deleted is gone from the file itself: a request that is answered, and a chat', async (t) => {
  const { at, first, person, stored } = await run(t, { CHAT_REQUESTS: '1' });
  await first.call('me', { name: 'Asha' });
  const ask = (contact) => fetch(`${at}/api/request`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Zubeida', contact, line: 'For a class.' }) });
  await ask('zubeida-first'); await ask('zubeida-second');
  assert.ok(stored().includes('zubeida-first') && stored().includes('zubeida-second'), 'a request can be read here until it is answered');
  const [one, two] = (await first.call('state')).requests;
  await first.call(`requests/${one.id}/no`, {});
  const { path } = await first.call(`requests/${two.id}/let-in`, {});
  await person('none').call(`join/${path.slice(4)}`, {});
  for (const words of ['zubeida-first', 'zubeida-second', 'For a class.']) assert.ok(!stored().includes(words), words);

  const { chatId } = await first.call('chats', { name: 'Seeds' });
  await first.call(`chats/${chatId}/messages`, { text: 'hello' });
  const { sealed } = (await first.raw('state')).chats[0].messages[0];
  assert.ok(stored().includes(sealed.slice(0, 60)));
  await first.call(`chats/${chatId}/delete`, {});
  assert.ok(!stored().includes(sealed.slice(0, 60)), 'not even locked');
});

test('the program keeps no network address, in its database or in what it prints', async (t) => {
  const { at, first, stored, seen } = await run(t, { CHAT_REQUESTS: '1' });
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.77', 'X-Real-IP': '203.0.113.77', 'User-Agent': 'Browser-of-Farhad' };
  await fetch(`${at}/chats`, { headers });
  await fetch(`${at}/api/state`, { headers: { ...headers, Cookie: `key=${first.key}` } });
  await fetch(`${at}/api/request`, { method: 'POST', headers, body: JSON.stringify({ name: 'Farhad', contact: 'by post', line: 'x' }) });
  assert.ok(stored().includes('by post'), 'the visit was noticed');
  for (const kept of [stored(), seen.log]) for (const word of ['203.0.113.77', 'Browser-of-Farhad']) assert.ok(!kept.includes(word), word);
});

test('what the server does know: who is in a chat, who wrote, when, whether it was an AI, and the length roughly', async (t) => {
  const { first, person, fromLink, file } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  await fromLink((await person('none').call(`invite/${path.slice(3)}`, { name: 'Ravi' })).ownLink).call('state');
  for (const text of ['no', 'a line of about a hundred letters '.repeat(3), 'long '.repeat(300)]) await first.call(`chats/${chatId}/messages`, { text });
  const db = new DatabaseSync(file);
  assert.equal(db.prepare('SELECT count(*) AS n FROM member WHERE chat_id = ?').get(chatId).n, 2);
  const [short, line, long] = db.prepare('SELECT * FROM message ORDER BY rowid').all();
  db.close();
  assert.deepEqual([short.sender_id, short.by_claude, Date.now() - short.at < 60000], [(await first.raw('state')).me.id, 0, true]);
  assert.equal(short.sealed.length, line.sealed.length, 'a word and a line look the same');
  assert.ok(long.sealed.length > line.sealed.length, 'a long message does not');
});

test('a limit: an old invitation is refused by the server, but it still opens the chat for somebody who also has the server\u2019s data', async (t) => {
  const { first, person, file } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  await first.call(`chats/${chatId}/invite-off`, {});
  await assert.rejects(person('none').call(`invite/${path.slice(3)}`), /turned off/);
  await first.call(`chats/${chatId}/messages`, { text: 'said after the link was turned off' });
  const db = new DatabaseSync(file), m = db.prepare('SELECT * FROM message').get();
  db.close();
  assert.equal((await open(path.split('#')[1], ['message', chatId, m.id, m.sender_id, 0, 0], m.sealed)).text, 'said after the link was turned off');
});

test('a limit: the server could show a message at another time, or hold it back, and nobody is told', async (t) => {
  const { first, file } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId } = await first.call('chats', { name: 'Seeds' });
  for (const text of ['one', 'two', 'three']) await first.call(`chats/${chatId}/messages`, { text });
  const db = new DatabaseSync(file);
  db.exec("UPDATE message SET at = 5 WHERE rowid = 3; DELETE FROM message WHERE rowid = 2");
  db.close();
  assert.deepEqual((await first.call('state')).chats[0].messages.map((m) => m.text), ['three', 'one']);
});

test('a limit: somebody in the chat who also runs the server could write under another name; the server alone could not', async (t) => {
  const { first, person, fromLink, file } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  const ravi = fromLink((await person('none').call(`invite/${path.slice(3)}`, { name: 'Ravi' })).ownLink), asha = (await first.raw('state')).me.id;
  await ravi.call(`chats/${chatId}/messages`, { text: 'mine' });
  const db = new DatabaseSync(file), forge = async (id, key) => db.prepare('INSERT INTO message (id, chat_id, sender_id, by_claude, notice, sealed, at, sent) VALUES (?, ?, ?, 0, 0, ?, ?, 1)').run(id, chatId, asha, await seal(key, ['message', chatId, id, asha, 0, 0], { text: 'I never wrote this' }), Date.now());
  await forge('forged-by-in', path.split('#')[1]);
  await forge('forged-by-ou', newKey());
  db.close();
  assert.deepEqual((await first.call('state')).chats[0].messages.filter((m) => m.mine).map((m) => m.text), ['I never wrote this', 'This message could not be opened on this device.']);
});

test('somebody who joins later is given nothing that was written before', async (t) => {
  const { first, person, fromLink } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  await first.call(`chats/${chatId}/messages`, { text: 'before' });
  const late = fromLink((await person('none').call(`invite/${path.slice(3)}`, { name: 'Late' })).ownLink);
  assert.deepEqual((await late.raw('state')).chats[0].messages, []);
  await first.call(`chats/${chatId}/messages`, { text: 'after' });
  assert.deepEqual((await late.call('state')).chats[0].messages.map((m) => m.text), ['after']);
});

test('in the browser: the pages ask nothing of any other site, and the key is not left in the address bar', async (t) => {
  let chromium;
  try { ({ chromium } = createRequire(join(execFileSync('npm', ['root', '-g']).toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so the page was not drawn'); }
  const { first, at } = await run(t, { CHAT_REQUESTS: '1' });
  await first.call('me', { name: 'Asha' });
  const { chatId } = await first.call('chats', { name: 'Seeds' });
  await first.call(`chats/${chatId}/messages`, { text: 'See <img src="https://example.org/seen.png"> https://example.org/x' });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const tab = await browser.newPage(), asked = [];
  tab.on('request', (r) => asked.push(r.url()));
  await tab.goto(at);
  await tab.goto(`${at}/k/${first.key}#${first.own}`);
  await tab.getByText('Seeds').filter({ visible: true }).first().click();
  await tab.getByText('example.org/seen.png').filter({ visible: true }).first().waitFor();
  assert.ok(asked.length > 3);
  assert.deepEqual(asked.filter((u) => !u.startsWith(at) && !u.startsWith('data:')), []);
  assert.equal(tab.url(), `${at}/chats`);
});
