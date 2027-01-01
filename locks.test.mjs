// What the server can and cannot know. Each of these would fail if a name, a message or a key reached it in a form that can be read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { codeOf, locksFor, newKey, newSelf, open, openSigned, pairWith, seal, sealSigned, beneath, turn } from './client.mjs';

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
  for (const who of [first, farhad]) { const { id, name } = (await who.raw('state')).me; keys.push((await open(who.own, ['me', id], name)).seed); }   // what each of them signs with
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
  await assert.rejects(first.raw('me', { id: newKey(), name: 'Asha' }), /not locked/);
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

test('who asks to join is shown to the first person’s own page, and to no key made for an AI', async (t) => {
  const { at, first, person } = await run(t, { CHAT_REQUESTS: '1' });
  await first.call('me', { name: 'Asha' });
  await fetch(`${at}/api/request`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Zubeida', contact: 'by post', line: 'For a class.' }) });
  const ai = person((await first.call('connector', {})).path.split('#')[0].split('/').pop());
  assert.equal((await first.raw('state')).requests.length, 1);
  assert.equal((await ai.raw('state')).requests, undefined);
});

test('the program keeps no network address, in its database or in what it prints', async (t) => {
  const { at, first, person, stored, seen } = await run(t, { CHAT_REQUESTS: '1' });
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.77', 'X-Real-IP': '203.0.113.77', 'User-Agent': 'Browser-of-Farhad' };
  const started = seen.log;
  await fetch(`${at}/chats`, { headers });
  await fetch(`${at}/api/state`, { headers: { ...headers, Cookie: `key=${first.key}` } });
  await fetch(`${at}/api/request`, { method: 'POST', headers, body: JSON.stringify({ name: 'Farhad', contact: 'by post', line: 'x' }) });
  assert.ok(stored().includes('by post'), 'the visit was noticed');
  for (const kept of [stored(), seen.log]) for (const word of ['203.0.113.77', 'Browser-of-Farhad']) assert.ok(!kept.includes(word), word);

  // The address the request really came from, which here is this computer's own. No header carries it, so it is looked for as well.
  await first.call('me', { name: 'Asha' });
  const { path } = await first.call('chats', { name: 'Seeds', people: 5 });
  const farhad = person((await person('none').call(`invite/${path.slice(3)}`, { name: 'Farhad' })).ownLink.slice(3).split('#')[0]);
  await farhad.raw('state');
  await fetch(`${at}/nowhere`);
  for (const own of ['127.0.0.1', '::1']) assert.ok(!stored().includes(own), own);
  assert.equal(seen.log, started, 'it prints nothing at all about a visit');
});

test('every key is 32 random bytes made on the person\u2019s own device, so none can be worked out from anything the server is sent', async (t) => {
  const { first, person } = await run(t);
  const made = new Set(), real = crypto.getRandomValues.bind(crypto);
  t.mock.method(crypto, 'getRandomValues', (bytes) => { real(bytes); if (bytes.length === 32) made.add(Buffer.from(bytes).toString('base64url')); return bytes; });
  await first.call('me', { name: 'Asha' });
  const paths = [];
  for (const name of ['Seeds', 'Rain']) paths.push((await first.call('chats', { name, people: 5 })).path);
  const { ownLink } = await person('none').call(`invite/${paths[0].slice(3)}`, { name: 'Farhad' });
  const { code } = await first.call('panel-code', {});
  const keys = { asha: first.own, farhad: ownLink.split('#')[1], seeds: paths[0].split('#')[1], rain: paths[1].split('#')[1], panel: code.split('.').at(-1) };
  for (const [whose, key] of Object.entries(keys)) assert.ok(made.has(key), `${whose}: not straight from the device\u2019s random numbers`);
  assert.equal(new Set(Object.values(keys)).size, 5, 'no two are the same');
});

test('the size of a locked message goes up in steps of 256, however long the message is', async () => {
  const key = newKey(), sizes = new Set();
  for (let n = 1; n <= 1100; n += 7) {
    const size = Buffer.from(await seal(key, ['message'], { text: 'a'.repeat(n) }), 'base64url').length - 28;   // 28 is what every lock adds
    assert.equal(size % 256, 0, `${n} letters: ${size}`);
    sizes.add(size);
  }
  assert.deepEqual([...sizes], [256, 512, 768, 1024, 1280]);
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
  assert.equal((await openSigned(path.split('#')[1], ['message', chatId, m.id, m.sender_id, 0, 0], m.sender_id, m.sealed)).text, 'said after the link was turned off');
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

// ---------- who wrote it ----------

// A chat with Asha, who made it, and Ravi, who also has the server's file and the chat's key: everything a dishonest person who runs the server could have.
async function insider(t) {
  const { first, person, fromLink, file } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  const ravi = fromLink((await person('none').call(`invite/${path.slice(3)}`, { name: 'Ravi' })).ownLink), key = path.split('#')[1];
  const ids = { asha: (await first.raw('state')).me.id, ravi: (await ravi.raw('state')).me.id };
  const seed = (await open(ravi.own, ['me', ids.ravi], (await ravi.raw('state')).me.name)).seed;   // Ravi's own
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  const plant = (id, sender, sealed) => db.prepare('INSERT INTO message (id, chat_id, sender_id, by_claude, notice, sealed, at, sent) VALUES (?, ?, ?, 0, 0, ?, ?, 1)').run(id, chatId, sender, sealed, Date.now());
  return { first, ravi, person, chatId, path, key, ids, seed, db, plant };
}

test('somebody in the chat who also runs the server cannot write under another name', async (t) => {
  const { first, chatId, key, ids, seed, plant } = await insider(t);
  await first.call(`chats/${chatId}/messages`, { text: 'I did write this' });
  const place = (id) => ['message', chatId, id, ids.asha, 0, 0], words = { text: 'I never wrote this' };
  plant('no-signature', ids.asha, await seal(key, place('no-signature'), words));
  plant('empty-signed', ids.asha, await seal(key, place('empty-signed'), { said: JSON.stringify(words), sign: '' }));
  plant('signed-by-in', ids.asha, await sealSigned(key, seed, place('signed-by-in'), words));
  plant('no-key-at-al', ids.asha, await sealSigned(newKey(), newKey(), place('no-key-at-al'), words));
  const signed = 'This message is not shown, because the person it is said to be from did not sign it.';
  assert.deepEqual((await first.call('state')).chats[0].messages.map((m) => m.text), ['I did write this', signed, signed, signed, 'This message could not be opened on this device.']);
});

test('a message somebody did sign cannot be changed, or put in another place, by an insider with the server', async (t) => {
  const { first, ravi, chatId, key, ids, db, plant } = await insider(t);
  await first.call(`chats/${chatId}/messages`, { text: 'Bring two tins' });
  const m = db.prepare('SELECT * FROM message').get(), place = (id) => ['message', chatId, id, ids.asha, 0, 0], real = await open(key, place(m.id), m.sealed);
  const show = async (id, value) => { plant(id, ids.asha, await seal(key, place(id), value)); return null; };
  await show('other-place1', real);   // the true words and signature, as another message
  const swap = async (value, about = place(m.id)) => { db.prepare('UPDATE message SET sealed = ? WHERE id = ?').run(await seal(key, about, value), m.id); return (await first.call('state')).chats[0].messages.find((one) => one.id === m.id).text; };
  assert.equal(await swap(real), 'Bring two tins', 'the same thing locked again still opens');
  assert.match(await swap({ ...real, said: real.said.replace('two', 'ten') }), /did not sign/);
  const bent = Buffer.from(real.sign, 'base64url'); bent[40] ^= 1;
  assert.match(await swap({ ...real, sign: bent.toString('base64url') }), /did not sign/);
  assert.match((await first.call('state')).chats[0].messages.find((one) => one.id === 'other-place1').text, /did not sign/);
  // Marked as an AI's, which its writer did not say.
  db.prepare('UPDATE message SET by_claude = 1 WHERE id = ?').run(m.id);
  assert.match(await swap(real, ['message', chatId, m.id, ids.asha, 1, 0]), /did not sign/);
});

test('nobody can be given another name: one that its owner did not sign is not shown', async (t) => {
  const { first, ravi, chatId, key, ids, seed, db } = await insider(t);
  const name = async (value) => db.prepare('UPDATE called SET name = ? WHERE person_id = ?').run(value, ids.asha);
  const sees = async () => (await ravi.call('state')).chats[0].members;
  assert.deepEqual(await sees(), ['Asha']);
  await name(await sealSigned(key, seed, ['name', chatId, ids.asha], 'Meera'));
  assert.deepEqual(await sees(), ['Somebody']);
  await name(await seal(key, ['name', chatId, ids.asha], 'Meera'));
  assert.deepEqual(await sees(), ['Somebody']);
});

test('the short code is the same on both screens, and another person under the same name has another', async (t) => {
  const { first, ravi, person, chatId, path, ids } = await insider(t);
  const [asha, his] = [await first.call('state'), await ravi.call('state')];
  assert.match(asha.me.code, /^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
  assert.equal(his.chats[0].others[0].code, asha.me.code);
  assert.equal(asha.chats[0].others[0].code, his.me.code);
  assert.notEqual(asha.me.code, his.me.code);
  // Ravi loses his key and comes back as a new person. The old one is told apart from the new, and the code is not the old one.
  const back = person(ravi.key);
  await back.call('afresh', { name: 'Ravi' });
  await back.call(`invite/${path.slice(3)}`, {});
  const [now] = (await first.call('state')).chats[0].others;
  assert.equal(now.name, 'Ravi (2)');
  assert.notEqual(now.id, ids.ravi);
  assert.notEqual(now.code, his.me.code);
});

test('nobody can come in under an id that is in use, and an id has to be the seed’s own', async (t) => {
  const { person, path, ids, ravi, key, chatId } = await insider(t);
  const other = newKey(), self = await newSelf(other, 'Meera');
  await assert.rejects(person('none').raw(`invite/${path.slice(3).split('#')[0]}`, { id: ids.asha, me: self.record, key: await seal(other, ['chat key', chatId], key), name: self.record }), /Load the page again/);
  await assert.rejects(ravi.raw('afresh', { id: ids.asha, name: self.record }), /Load the page again/);
  assert.equal((await ravi.call('state')).chats.length, 1, 'refused before anything was lost');
});

test('a second page that was open before the first person had a name goes on hearing of changes', async (t) => {
  const { first, at } = await run(t);
  const stop = new AbortController(), res = await fetch(`${at}/api/events`, { headers: { Cookie: `key=${first.key}` }, signal: stop.signal }), heard = res.body.getReader();
  const until = async (word) => { for (let got = ''; !got.includes(word);) got += new TextDecoder().decode((await heard.read()).value); };
  await until('open');
  await first.call('me', { name: 'Asha' });   // the id changes here
  await until('changed');
  await first.call('chats', { name: 'Seeds' });
  await until('changed');
  stop.abort();
});

test('in the browser: both see the same code, a tick stays in that browser, and a checked name carries a mark', async (t) => {
  let chromium;
  try { ({ chromium } = createRequire(join(execFileSync('npm', ['root', '-g']).toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so the page was not drawn'); }
  const { first, person, fromLink, at } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  const link = (await person('none').call(`invite/${path.slice(3)}`, { name: 'Ravi' })).ownLink, ravi = fromLink(link);
  await ravi.call(`chats/${chatId}/messages`, { text: 'Two tins will do.' });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = async (address, width) => {
    const tab = await (await browser.newContext({ viewport: { width, height: 844 } })).newPage();
    tab.on('pageerror', (e) => assert.fail(e.message));
    await tab.goto(at + address);
    await tab.getByText('Two tins will do.').filter({ visible: true }).first().waitFor();
    return tab;
  };
  const shot = async (tab, name) => process.env.SHOTS && tab.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });
  const details = async (tab) => { await tab.getByRole('button', { name: 'More' }).click(); await tab.locator('.people').waitFor(); return tab.locator('.people .code').allInnerTexts(); };
  const hers = await page(`/k/${first.key}#${first.own}`, 1280), his = await page(link, 390);
  const [herOwn, ravis] = await details(hers), [hisOwn, ashas] = await details(his);
  assert.deepEqual([herOwn, hisOwn], [ashas, ravis]);
  assert.match(herOwn, /^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
  await hers.getByLabel('We compared this code and it is the same').check();
  await shot(hers, 'codes-1280.png'); await shot(his, 'codes-390.png');
  await hers.reload();
  await hers.locator('.msg .same').waitFor();
  await shot(hers, 'marked-1280.png');
  assert.equal(await his.locator('.same').count(), 0);
  await details(hers);
  await hers.getByLabel('We compared this code and it is the same').uncheck();
  await hers.getByRole('button', { name: 'Back to the chat' }).click();
  assert.equal(await hers.locator('.same').count(), 0);
});

test('the signatures are Ed25519 as published: the panel’s library, the platform and Python agree', async (t) => {
  const { getPublicKeyAsync, signAsync, verifyAsync } = await import('./panel/hooks/vendor/noble-ed25519-3.3.0.js');
  // RFC 8032, section 7.1, test 3.
  const un = (hex) => new Uint8Array(Buffer.from(hex, 'hex')), seed = un('c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7'), words = un('af82');
  const id = 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025';
  const signature = '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a';
  assert.equal(Buffer.from(await getPublicKeyAsync(seed)).toString('hex'), id);
  assert.equal(Buffer.from(await signAsync(words, seed)).toString('hex'), signature);
  assert.ok(await verifyAsync(un(signature), words, un(id), { zip215: false }));

  // What client.mjs signs with the platform, the library accepts, and refuses with any byte changed.
  const key = newKey(), me = await newSelf(newKey(), 'Asha'), about = ['message', 'c', 'm', me.id, 0, 0], text = 'बीज सूखे रखें';
  assert.equal(Buffer.from(await getPublicKeyAsync(Buffer.from(me.seed, 'base64url'))).toString('base64url'), me.id);
  const { said, sign } = await open(key, about, await sealSigned(key, me.seed, about, { text }));
  const bytes = new TextEncoder().encode(JSON.stringify(['twicesaid signed 1', ...about, said])), s = new Uint8Array(Buffer.from(sign, 'base64url')), p = new Uint8Array(Buffer.from(me.id, 'base64url'));
  assert.ok(await verifyAsync(s, bytes, p, { zip215: false }));
  for (const at of [0, 31, 32, 63]) { const bent = s.slice(); bent[at] ^= 1; assert.equal(await verifyAsync(bent, bytes, p, { zip215: false }), false, `byte ${at}`); }
  // And what the library signs, client.mjs accepts.
  const theirs = await seal(key, about, { said, sign: Buffer.from(await signAsync(bytes, new Uint8Array(Buffer.from(me.seed, 'base64url')))).toString('base64url') });
  assert.deepEqual(await openSigned(key, about, me.id, theirs), { text });

  try { execFileSync('python3', ['-c', 'import cryptography'], { stdio: 'ignore' }); } catch { return t.diagnostic('Python with its cryptography package is not installed'); }
  assert.equal(execFileSync('python3', ['-c', `
import sys, base64, hashlib, json
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
d = lambda x: base64.urlsafe_b64decode(x + '=' * (-len(x) % 4))
Ed25519PublicKey.from_public_bytes(d(sys.argv[1])).verify(d(sys.argv[2]), base64.b64decode(sys.argv[3]))
n = int.from_bytes(hashlib.sha256(json.dumps(['twicesaid code 1', sys.argv[1]], separators=(',', ':')).encode()).digest()[:10], 'big')
c = ''.join('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n >> 5 * i & 31] for i in range(15, -1, -1))
print('-'.join(c[i:i + 4] for i in range(0, 16, 4)))`, me.id, sign, Buffer.from(bytes).toString('base64')]).toString().trim(), await codeOf(me.id));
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

test('seeing through: a lock is tried in earnest, so a changed place or a false signature shows as a failure', async (t) => {
  const { first, person, fromLink, file } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId, path } = await first.call('chats', { name: 'Seeds', people: 5 });
  const ravi = fromLink((await person('none').call(`invite/${path.slice(3)}`, { name: 'Ravi' })).ownLink);
  await first.call(`chats/${chatId}/messages`, { text: 'I said this' });
  const seen = async () => ravi.call.tries(chatId, (await ravi.call('state')).chats[0].messages[0]);
  const { signature, inside, ...good } = await seen();
  assert.deepEqual(good, { rightKey: true, otherKey: false, changed: false, moved: false, marked: false, signed: true });
  assert.ok(inside.includes('I said this') && !inside.includes(path.split('#')[1]));
  assert.equal(Buffer.from(signature, 'base64url').length, 64);
  const theirs = (await ravi.raw('state')).chats[0];
  assert.equal(ravi.call.held.chats.get(chatId).messages.get(theirs.messages[0].id), theirs.messages[0].sealed);
  // Asha locks words and says they are Ravi's. Everybody in a chat has its key, so it opens, and only the signature shows it.
  const db = new DatabaseSync(file), id = theirs.messages[0].id, him = theirs.people.find((p) => p.id !== theirs.messages[0].sender).id;
  const key = path.split('#')[1], seed = (await open(first.own, ['me', (await first.raw('state')).me.id], (await first.raw('state')).me.name)).seed;
  db.prepare('UPDATE message SET sender_id = ?, sealed = ? WHERE id = ?').run(him, await sealSigned(key, seed, ['message', chatId, id, him, 0, 0], { text: 'not his' }), id);
  const forged = await seen();
  assert.deepEqual([forged.rightKey, forged.signed], [true, false]);
  db.prepare('UPDATE message SET by_claude = 1').run();
  assert.equal((await seen()).rightKey, false);
  db.close();
  // What would leave is locked, opens with the chat's key, and is not sent.
  const would = await ravi.call.wouldLeave(chatId, 'only a try');
  assert.ok(!would.includes('only a try') && (await ravi.raw('state')).chats[0].messages.length === 1);
});

test('seeing through: three layers at once, and one more turns off the one opened first', () => {
  const on = (open) => open.map((o) => o.layer).join('');
  let open = [];
  for (const [n, layer] of ['a', 'b', 'c'].entries()) open = turn(open, 'x', layer, n);
  assert.equal(on(open), 'abc');
  assert.equal(on(turn(open, 'y', 'd', 3)), 'bcd');
  assert.equal(on(turn(open, 'x', 'b', 3)), 'ac');   // pressed again, it goes off, and nothing else does
  assert.equal(on(turn(turn(open, 'x', 'a', 3), 'x', 'a', 4)), 'bca');   // opened again, it is the newest
});

test('seeing through: a lock that failed is said to have failed', () => {
  const m = { id: 'm', sender: 's', at: 0, missed: [] }, sealed = 'A'.repeat(400), good = { rightKey: true, otherKey: false, changed: false, moved: false, marked: false, signed: true, inside: '', signature: '' };
  const says = (found) => JSON.stringify(beneath(m, sealed, found));
  assert.ok(!/failed|Do not trust/.test(says(good)));
  for (const wrong of [{ rightKey: false }, { otherKey: true }, { changed: true }, { moved: true }, { marked: true }]) assert.match(says({ ...good, ...wrong }), /the lock has failed/);
  assert.match(says({ ...good, signed: false }), /Do not trust this message/);
});

test('seeing through, in the browser: off at first, only what was pressed opens, the oldest closes, and the page around it does not change', async (t) => {
  let chromium;
  try { ({ chromium } = createRequire(join(execFileSync('npm', ['root', '-g']).toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so the page was not drawn'); }
  const { first, at } = await run(t);
  await first.call('me', { name: 'Asha' });
  const { chatId } = await first.call('chats', { name: 'Seeds' });
  for (const text of ['first words', 'second words']) await first.call(`chats/${chatId}/messages`, { text });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  for (const width of [1280, 390]) {
    const tab = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage(), posted = [];
    tab.on('request', (r) => r.method() === 'POST' && posted.push(r.url()));
    await tab.goto(`${at}/k/${first.key}#${first.own}`);
    const second = tab.locator('#messages .msg').nth(1);
    await second.waitFor();
    assert.equal(await tab.locator('.thin:visible').count(), 0);
    const around = () => tab.evaluate(() => [...document.querySelectorAll('.msg > .text, #title')].map((el) => el.textContent + getComputedStyle(el).color + getComputedStyle(document.querySelector('#main')).backgroundColor).join());
    const before = await around();
    await tab.getByRole('button', { name: 'See through this page' }).click();
    assert.equal(await around(), before);
    // Given the name of a layer, gives back its switch in the second message's window.
    const layer = (name) => second.locator('.layers').getByRole('button', { name, exact: true });
    await second.locator('.text').click();
    await layer('What the server has').click();
    await second.getByRole('button', { name: /^Show all/ }).click();
    assert.equal(await second.locator('.held').textContent(), (await first.raw('state')).chats[0].messages[1].sealed);
    await layer('Try the right key').click();
    await second.getByText('It opened.').waitFor();
    await layer('Try another key').click();
    assert.deepEqual(await second.locator('[aria-pressed="true"]').allTextContents(), ['What the server has', 'Try the right key', 'Try another key']);
    assert.equal(await second.getByText('It did not open.').count(), 1);
    await second.locator('.at').click();   // a fourth, in another part of the message
    assert.deepEqual(await second.locator('[aria-pressed="true"]').allTextContents(), ['Who says so', 'Try the right key', 'Try another key']);
    assert.equal(await second.getByText('has failed').count(), 0);
    assert.equal(await around(), before);
    assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight));
    assert.ok(!(await tab.innerText('body')).includes(first.own));
    assert.deepEqual(posted, []);
    await tab.getByRole('button', { name: 'Done' }).click();
    assert.equal(await tab.locator('.thin:visible, .glass:visible').count(), 0);
  }
});
