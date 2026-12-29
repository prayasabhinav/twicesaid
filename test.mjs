// node --test test.mjs   (Node 24). Test 7 also draws the page in Chrome if Playwright is installed globally.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { framed, merge, serve } from './server.mjs';
import { isAddress, rawMessage } from './mail.mjs';

const file = join(mkdtempSync(join(tmpdir(), 'twicesaid-')), 'test.db');
let server, at;
const people = {};

const request = async (who, path, data, method = data ? 'POST' : 'GET') => {
  const res = await fetch(at + '/api/' + path, { method, headers: { Cookie: `key=${who.key}`, ...(data && { 'Content-Type': 'application/json' }) }, body: data && JSON.stringify(data) });
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
};
const rpc = async (path, method, params) => {
  const res = await fetch(at + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: res.status, body: await res.json() };
};
const tool = async (who, name, args = {}) => (await rpc(who.mcp, 'tools/call', { name, arguments: args })).body.result;
const read = async (who, args) => (await tool(who, 'read_messages', args)).content[0].text;
const stateOf = async (who) => (await request(who, 'state')).body;
const say = (who, chat, text) => request(who, `chats/${chat}/messages`, { text });
const find = async (who, text) => (await stateOf(who)).chats.flatMap((c) => c.messages).find((m) => m.text === text);
const give = async (who, text) => request(who, `messages/${(await find(who, text)).id}/give`, {});
const connect = async (who) => (who.mcp = (await request(who, 'connector', {})).body.path);
const join_ = async (owner, chat, name) => {
  const token = (await request(owner, `chats/${chat}/invite`, {})).body.path.slice(3);
  const res = await request({ key: 'none' }, `invite/${token}`, { name });
  return { key: /key=([\w-]+)/.exec(res.cookie)[1], token, cookie: res.cookie };
};
let chat;

const boxed = async (key, path, data) => {
  const res = await fetch(`${at}/box/${path}`, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, ...(data && { 'Content-Type': 'application/json' }) }, body: data && JSON.stringify(data) });
  return { status: res.status, body: await res.json() };
};
const pair = async (who) => {
  const { code } = (await request(who, 'box-code', {})).body;
  return { code, ...(await boxed('', 'pair', { code })) };
};

test.before(async () => {
  server = serve({ file, port: 0 });
  await new Promise((r) => server.once('listening', r));
  at = `http://127.0.0.1:${server.address().port}`;
  const db = new DatabaseSync(file);
  db.prepare('INSERT INTO person (id, name, page_hash) VALUES (?, ?, ?)').run('p1', '', createHash('sha256').update('firstkey').digest('hex'));
  db.close();
  people.asha = { key: 'firstkey' };
  await request(people.asha, 'me', { name: 'Asha' });
  chat = (await request(people.asha, 'chats', { name: 'Seed library' })).body.chatId;
  people.ravi = await join_(people.asha, chat, 'Ravi');
  await connect(people.asha);
  await connect(people.ravi);
});
test.after(() => { server.closeAllConnections(); server.close(); });

test('1. the connector returns a message only once it is given, and then once', async () => {
  await say(people.asha, chat, 'Can you bring the okra seeds?');
  assert.doesNotMatch(await read(people.ravi), /okra/);
  assert.equal((await give(people.ravi, 'Can you bring the okra seeds?')).status, 200);
  const first = await read(people.ravi);
  assert.match(first, /okra/);
  assert.match(first, /written by Asha, a person/);
  assert.match(first, /ask me before doing any of it/);
  assert.doesNotMatch(await read(people.ravi), /okra/);
});

test("2. a Claude's draft is invisible to the other person until sent, and a discarded one for ever", async () => {
  const unseen = async (text) => {
    assert.ok(!JSON.stringify(await stateOf(people.ravi)).includes(text));
    assert.doesNotMatch(await read(people.ravi), new RegExp(text));
    assert.doesNotMatch(await read(people.ravi, { chat }), new RegExp(text));
  };
  assert.match((await tool(people.asha, 'write_message', { chat: 'seed LIBRARY', text: 'draft-one' })).content[0].text, /NOT SENT/);
  await tool(people.asha, 'write_message', { chat, text: 'draft-two' });
  await unseen('draft-one');
  const one = await find(people.asha, 'draft-one');
  assert.equal(one.draft, true);
  for (const verb of ['give', 'send', 'discard']) assert.equal((await request(people.ravi, `messages/${one.id}/${verb}`, {})).status, 404);
  assert.equal((await request(people.asha, `messages/${(await find(people.asha, 'draft-two')).id}/discard`, {})).status, 200);
  await unseen('draft-two');
  assert.equal(await find(people.asha, 'draft-two'), undefined);
  const posted = await request(people.asha, `chats/${chat}/drafts`, { text: 'draft-three' });
  assert.equal(posted.status, 200);
  await unseen('draft-three');
  const three = await find(people.asha, 'draft-three');
  assert.deepEqual([three.id, three.draft, three.byAI], [posted.body.id, true, true]);
  assert.equal((await request(people.asha, `chats/${chat}/drafts`, { text: 'x'.repeat(7001) })).status, 400);
  await request(people.asha, `messages/${three.id}/discard`, {});
  await request(people.asha, `messages/${one.id}/send`, {});
  assert.equal((await find(people.ravi, 'draft-one')).byAI, true);
  assert.doesNotMatch(await read(people.ravi), /draft-one/);
  await give(people.ravi, 'draft-one');
  assert.match(await read(people.ravi), /written by Asha's AI/);
});

test("3. the connector's key is refused wherever something is given, sent, invited, accepted or stopped", async () => {
  await say(people.asha, chat, 'held for the key test');
  await tool(people.ravi, 'write_message', { chat, text: 'ravi draft' });
  const held = (await find(people.ravi, 'held for the key test')).id, draft = (await find(people.ravi, 'ravi draft')).id;
  const token = (await request(people.asha, `chats/${chat}/invite`, {})).body.path.slice(3);
  const key = people.ravi.mcp.slice(5), bot = { key };
  for (const [path, data] of [[`messages/${held}/give`, {}], [`messages/${draft}/send`, {}], [`messages/${draft}/discard`, {}],
    [`chats/${chat}/messages`, { text: 'x' }], [`chats/${chat}/drafts`, { text: 'x' }], [`chats/${chat}/invite`, {}], [`chats/${chat}/stop`, { stopped: true }],
    [`chats/${chat}/leave`, {}], [`chats/${chat}/invite-off`, {}], ['link', {}], ['panel-code', {}], ['panel-off', {}], ['chats', { name: 'x' }], ['connector', {}], ['me', { name: 'x' }], ['state'], ['events']]) {
    assert.equal((await request(bot, path, data)).status, 401, path);
    const bearer = await fetch(`${at}/api/${path}`, { headers: { Authorization: `Bearer ${key}` } });
    assert.equal(bearer.status, 401, path);
  }
  // Accepting needs no sign-in by design, so there the key must count for nothing: it cannot join as its owner.
  assert.equal((await request(bot, `invite/${token}`, {})).status, 400);
  assert.equal((await fetch(`${at}/k/${key}`, { redirect: 'manual' })).status, 404);
  const tools = (await rpc(people.ravi.mcp, 'tools/list')).body.result.tools.map((t) => t.name);
  assert.deepEqual(tools, ['start_chat', 'read_messages', 'open_chat', 'write_message']);   // start_chat makes a new chat only: its own test is below
  for (const path of ['box-code', 'box-withdraw']) assert.equal((await request(bot, path, {})).status, 401);
  assert.equal((await boxed(key, 'state')).status, 401);
  assert.equal((await rpc(people.ravi.mcp, 'tools/call', { name: 'give', arguments: {} })).body.error.code, -32601);
  assert.equal((await find(people.ravi, 'held for the key test')).given, false);
  assert.equal((await find(people.ravi, 'ravi draft')).draft, true);
});

test('4. somebody who is not a member can read and write nothing of a chat', async () => {
  const other = (await request(people.asha, 'chats', { name: 'Elsewhere' })).body.chatId;
  const meena = await join_(people.asha, other, 'Meena');
  await connect(meena);
  await say(people.asha, chat, 'members-only-text');
  const msg = (await find(people.ravi, 'members-only-text')).id;
  assert.ok(!JSON.stringify(await stateOf(meena)).includes('members-only-text'));
  assert.ok(!JSON.stringify(await stateOf(meena)).includes('Seed library'));
  for (const path of ['messages', 'drafts', 'invite', 'stop']) assert.equal((await request(meena, `chats/${chat}/${path}`, { text: 'intrude', stopped: true })).status, 404, path);
  for (const verb of ['give', 'send', 'discard']) assert.equal((await request(meena, `messages/${msg}/${verb}`, {})).status, 404, verb);
  for (const wanted of [chat, 'Seed library']) {
    assert.equal((await tool(meena, 'read_messages', { chat: wanted })).isError, true);
    assert.equal((await tool(meena, 'write_message', { chat: wanted, text: 'intrude' })).isError, true);
  }
  assert.doesNotMatch(await read(meena), /members-only|Seed library/);
  assert.equal(await find(people.ravi, 'intrude'), undefined);
});

test('5. an invitation works once', async () => {
  const { token, cookie } = await join_(people.asha, chat, 'Kiran');
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await request({ key: 'none' }, `invite/${token}`)).status, 404);
  assert.equal((await request({ key: 'none' }, `invite/${token}`, { name: 'Twice' })).status, 404);
});

test('6. with messages stopped nothing is delivered and the sender is told; taken back, new ones arrive', async () => {
  await say(people.asha, chat, 'before-stop');
  await give(people.ravi, 'before-stop');
  await request(people.ravi, `chats/${chat}/stop`, { stopped: true });
  await say(people.asha, chat, 'while-stopped');
  assert.equal(await find(people.ravi, 'while-stopped'), undefined);
  assert.deepEqual((await find(people.asha, 'while-stopped')).missed, ['Ravi']);
  assert.doesNotMatch(await read(people.ravi), /before-stop|while-stopped/);
  await request(people.ravi, `chats/${chat}/stop`, { stopped: false });
  await say(people.asha, chat, 'after-stop');
  assert.ok(await find(people.ravi, 'after-stop'));
  assert.equal(await find(people.ravi, 'while-stopped'), undefined);
});

test('7. markup in a message is shown as text', async (t) => {
  const nasty = '<script>window.hit=1</script><img src=x onerror="window.hit=2">';
  await say(people.asha, chat, nasty);
  assert.equal((await find(people.ravi, nasty)).text, nasty);
  const page = await (await fetch(at)).text();
  assert.doesNotMatch(page, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  let chromium;
  try { ({ chromium } = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so the page was not drawn'); }
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'key', value: people.ravi.key, url: at }]);
    const tab = await context.newPage();
    await tab.goto(`${at}/chats`);
    await tab.locator('#list').getByRole('button', { name: /Seed library/ }).click();
    await tab.getByText(nasty, { exact: true }).last().waitFor();
    // A bubble at opacity 0 still counts as visible to Playwright, so ask what is painted.
    await tab.waitForTimeout(500);
    assert.deepEqual(await tab.locator('#messages .msg').evaluateAll((all) => all.filter((m) => getComputedStyle(m).opacity !== '1').length), 0);
    assert.equal(await tab.locator('#messages img, #messages script').count(), 0);
    assert.equal(await tab.evaluate(() => window.hit), undefined);
  } finally { await browser.close(); }
});

test('8. a waiting call returns within a second of a message being given', async () => {
  await read(people.ravi);
  await say(people.asha, chat, 'wake-up');
  let done = 0;
  const waiting = read(people.ravi, { wait_seconds: 20 }).then((text) => { done = Date.now(); return text; });
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(done, 0, 'it should still be waiting');
  const given = Date.now();
  await give(people.ravi, 'wake-up');
  assert.match(await waiting, /wake-up/);
  assert.ok(done - given < 1000);
});

test('8b. a caller that gives up does not use the message up', async () => {
  await say(people.asha, chat, 'not-lost');
  const stop = new AbortController();
  const held = fetch(at + people.ravi.mcp, { method: 'POST', signal: stop.signal, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_messages', arguments: { wait_seconds: 20 } } }) });
  await new Promise((r) => setTimeout(r, 300));
  stop.abort();
  await held.catch(() => {});
  await new Promise((r) => setTimeout(r, 100));
  await give(people.ravi, 'not-lost');
  assert.match(await read(people.ravi), /not-lost/);
});

test('9. a replaced connector address stops working at once', async () => {
  const old = people.ravi.mcp;
  await connect(people.ravi);
  assert.equal((await rpc(old, 'tools/list')).status, 404);
  assert.equal((await rpc(people.ravi.mcp, 'tools/list')).status, 200);
});

test('limits: a long message and a form post from another site are refused', async () => {
  assert.equal((await say(people.asha, chat, 'x'.repeat(7001))).status, 400);
  assert.equal((await tool(people.asha, 'write_message', { chat, text: 'x'.repeat(7001) })).isError, true);
  const forged = await fetch(`${at}/api/chats`, { method: 'POST', headers: { Cookie: 'key=firstkey', 'Content-Type': 'text/plain' }, body: '{"name":"x"}' });
  assert.equal(forged.status, 415);
});

test('10. a code for the box works once and expires', async () => {
  const first = await pair(people.ravi);
  assert.equal(first.status, 200);
  assert.equal((await boxed('', 'pair', { code: first.code })).status, 404);
  const { code } = (await request(people.ravi, 'box-code', {})).body;
  const db = new DatabaseSync(file);
  assert.ok(db.prepare('SELECT expires FROM box_code').get().expires - Date.now() <= 5 * 60000);
  db.prepare('UPDATE box_code SET expires = ?').run(Date.now() - 1);
  db.close();
  assert.equal((await boxed('', 'pair', { code })).status, 404);
});

test("11. the box's key is refused after it is withdrawn, and it cannot invite or make a connector", async () => {
  const { key } = (await pair(people.ravi)).body;
  assert.equal((await boxed(key, 'state')).status, 200);
  for (const path of ['connector', 'box-code', `chats/${chat}/invite`, 'chats']) assert.equal((await boxed(key, path, {})).status, 404, path);
  assert.equal((await request({ key }, 'state')).status, 401);
  await request(people.ravi, 'box-withdraw', {});
  assert.equal((await boxed(key, 'state')).status, 401);
  assert.equal((await boxed(key, `chats/${chat}/messages`, { text: 'x' })).status, 401);
});

test('12. open_chat returns no message text, and the box itself holds none', async () => {
  await say(people.asha, chat, 'secret-until-pressed');
  await give(people.ravi, 'secret-until-pressed');
  const opened = await tool(people.ravi, 'open_chat');
  const resource = (await rpc(people.ravi.mcp, 'resources/read', { uri: 'ui://twicesaid/box' })).body.result.contents[0];
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app');
  assert.deepEqual(resource._meta.ui.csp.connectDomains, [at]);
  assert.doesNotMatch(JSON.stringify(opened) + resource.text, /secret-until-pressed|Seed library/);
  await read(people.ravi);
});

test('13. what the box hands to sendMessage names the sender, holds the message and says to ask first', async () => {
  await say(people.asha, chat, 'x'.repeat(7000));
  await say(people.asha, chat, 'water the beans');
  const { key } = (await pair(people.ravi)).body;
  const messages = (await boxed(key, 'state')).body.chats.flatMap((c) => c.messages);
  const hand = (m) => framed(m, { name: 'Seed library' });   // the box frames a message itself, with the server's own function
  const text = hand(messages.find((m) => m.text === 'water the beans'));
  assert.match(text, /written by Asha, a person\nwater the beans\n/);
  assert.match(text, /ask me before doing any of it/);
  assert.ok(hand(messages.find((m) => m.text.length === 7000)).length <= 8000);
  const id = messages.find((m) => m.text === 'water the beans').id;
  assert.equal((await boxed(key, `messages/${id}/boxed`, {})).status, 200);
  assert.doesNotMatch(await read(people.ravi), /water the beans/);
});

// ---------- added 29 December 2026: group links, leaving, the panel's code, the old database ----------

const db_ = (work) => { const db = new DatabaseSync(file); try { return work(db); } finally { db.close(); } };
const newChat = async (name) => (await request(people.asha, 'chats', { name })).body.chatId;
const groupLink = async (chatId, group) => request(people.asha, `chats/${chatId}/invite`, { group });
const accept = async (token, name) => {
  const res = await request({ key: 'none' }, `invite/${token}`, { name });
  return { ...res, key: /key=([\w-]+)/.exec(res.cookie ?? '')?.[1] };
};

test('14. a group link lets in up to its number, says how many, and refuses a name already taken', async () => {
  const room = await newChat('Studio');
  for (const bad of [1, 101, 2.5, 'x']) assert.equal((await groupLink(room, bad)).status, 400, String(bad));
  const token = (await groupLink(room, 2)).body.path.slice(3);
  const one = await accept(token, 'Tanu');
  assert.equal(one.status, 200);
  assert.equal((await accept(token, 'tanu')).status, 400);
  assert.equal((await accept(token, 'Asha')).status, 400);
  assert.equal((await stateOf(people.asha)).chats.find((c) => c.id === room).group.joined, 1);
  assert.equal((await stateOf({ key: one.key })).chats[0].group, null, 'only the maker is told about the link');
  // Somebody already in it who opens the link again is shown to their chat, even once it is full.
  assert.equal((await accept(token, 'Irfan')).status, 200);
  assert.deepEqual((await request({ key: one.key }, `invite/${token}`)).body, { chat: 'Studio', chatId: room, member: true });
  assert.match((await accept(token, 'Late')).body.error, /full/);
  assert.equal(db_((db) => db.prepare('SELECT count(*) AS n FROM invite WHERE hash = ?').get(token).n), 0, 'only the hash is stored');
});

test('15. a group link stops after 7 days, can be turned off, and a new one ends the old', async () => {
  const room = await newChat('Crit');
  const first = (await groupLink(room, 40)).body;
  assert.ok(Math.abs(first.expires - Date.now() - 7 * 86400000) < 10000);
  const second = (await groupLink(room, 40)).body;
  assert.equal((await accept(first.path.slice(3), 'Meena')).status, 404);
  db_((db) => db.prepare('UPDATE invite SET expires = ? WHERE chat_id = ?').run(Date.now() - 1, room));
  assert.match((await accept(second.path.slice(3), 'Meena')).body.error, /ended/);
  assert.equal((await stateOf(people.asha)).chats.find((c) => c.id === room).group, null);
  const third = (await groupLink(room, 40)).body.path.slice(3);
  const meena = await accept(third, 'Meena');
  assert.equal((await request({ key: meena.key }, `chats/${room}/invite-off`, {})).status, 403);
  assert.equal((await request(people.asha, `chats/${room}/invite-off`, {})).status, 200);
  assert.equal((await accept(third, 'Kabir')).status, 404);
});

test('16. leaving takes the chat from that person only; their messages stay and their name stays theirs', async () => {
  const room = await newChat('Allotment');
  const link = (await groupLink(room, 10)).body.path.slice(3);
  const sam = { key: (await accept(link, 'Sam')).key };
  await connect(sam);
  await say(people.asha, room, 'before-leaving');
  await say(sam, room, 'sam-was-here');
  await give(sam, 'before-leaving');
  await tool(sam, 'write_message', { chat: room, text: 'sam-draft' });
  assert.equal((await request(sam, `chats/${room}/leave`, {})).status, 200);
  assert.deepEqual((await stateOf(sam)).chats, []);
  assert.doesNotMatch(await read(sam), /before-leaving|Allotment/);
  assert.equal((await say(sam, room, 'x')).status, 404);
  assert.equal((await find(people.asha, 'sam-was-here')).from, 'Sam');
  await say(people.asha, room, 'after-leaving');
  assert.equal((await accept(link, 'Sam')).status, 400, 'nobody else may take the name on those messages');
  assert.equal((await request(sam, `invite/${link}`, {})).status, 200, 'they may come back, under their own');
  assert.equal(await find(sam, 'after-leaving'), undefined);
  assert.equal(await find(sam, 'before-leaving'), undefined);
  assert.equal(await find(sam, 'sam-draft'), undefined);
  // The maker leaving ends their invitations.
  await request(people.asha, `chats/${room}/leave`, {});
  assert.equal((await accept(link, 'Nobody')).status, 404);
});

test("17. the panel's code works once, only for the panel, and its key can be taken away", async () => {
  const pairPanel = (code) => request({ key: 'none' }, 'panel-pair', { code });
  const boxCode = (await request(people.ravi, 'box-code', {})).body.code;
  assert.equal((await pairPanel(boxCode)).status, 404);
  const { code } = (await request(people.ravi, 'panel-code', {})).body;
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await boxed('', 'pair', { code })).status, 404);
  const paired = await pairPanel(code.toLowerCase().replace('-', ''));
  assert.equal(paired.status, 200);
  assert.equal((await pairPanel(code)).status, 404);
  const late = (await request(people.ravi, 'panel-code', {})).body.code;
  db_((db) => db.prepare("UPDATE box_code SET expires = ? WHERE kind = 'panel'").run(Date.now() - 1));
  assert.equal((await pairPanel(late)).status, 404);
  assert.equal((await stateOf(people.ravi)).me.panelAt, null);
  const res = await fetch(`${at}/api/state`, { headers: { Cookie: `key=${paired.body.key}`, 'X-Panel': '1' } });
  assert.equal((await res.json()).me.name, 'Ravi');
  assert.ok((await stateOf(people.ravi)).me.panelAt, 'the page can say that the panel is connected');
  await request(people.ravi, 'panel-off', {});
  assert.equal((await request({ key: paired.body.key }, 'state')).status, 401);
  assert.equal((await stateOf(people.ravi)).me.panelAt, null);
});

test('18. a link sent to oneself signs in, beside the first', async () => {
  const path = (await request(people.ravi, 'link', {})).body.path;
  const res = await fetch(at + path, { redirect: 'manual' });
  assert.equal(res.status, 302);
  const key = /key=([\w-]+)/.exec(res.headers.get('set-cookie'))[1];
  assert.equal((await stateOf({ key })).me.name, 'Ravi');
  assert.equal((await stateOf(people.ravi)).me.name, 'Ravi');
});

test('19. a database from the first version opens with everything kept', async () => {
  const old = JSON.parse(readFileSync(new URL('./fixtures/old.json', import.meta.url)));
  const copy = join(mkdtempSync(join(tmpdir(), 'twicesaid-old-')), 'old.db');
  copyFileSync(new URL('./fixtures/old.db', import.meta.url), copy);
  for (const round of [1, 2]) {   // the change to the tables runs once; the second start finds it done
    const again = serve({ file: copy, port: 0 });
    await new Promise((r) => again.once('listening', r));
    const base = `http://127.0.0.1:${again.address().port}`;
    const get = (key, path, data) => fetch(`${base}/api/${path}`, { method: data ? 'POST' : 'GET', headers: { Cookie: `key=${key}`, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) });
    const asha = await (await get('oldasha', 'state')).json();
    assert.equal(asha.chats[0].name, 'Old garden');
    assert.ok(asha.chats[0].messages.some((m) => m.text === 'an old message'));
    const ravi = await (await get(old.ravi, 'state')).json();
    assert.ok(ravi.chats[0].messages.some((m) => m.text === 'an old draft' && m.draft));
    assert.equal((await fetch(base + old.connector, { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).status, 200);
    if (round === 1) {
      assert.equal((await get('none', `invite/${old.unused}`, { name: 'Zoya' })).status, 200);
      assert.equal((await get('none', `invite/${old.unused}`, { name: 'Again' })).status, 404, 'an old invitation still lets in one person');
      assert.equal((await get('oldasha', `chats/${old.chat}/invite`, { group: 5 })).status, 200);
    }
    again.closeAllConnections();
    await new Promise((r) => again.close(r));
  }
});

test('20. no screen says Claude except where a person has picked a Claude app, and the box never does', async (t) => {
  assert.doesNotMatch(readFileSync(new URL('./public/box.html', import.meta.url), 'utf8'), /Claude/);
  const { tools } = (await rpc(people.ravi.mcp, 'tools/list')).body.result;
  assert.doesNotMatch(JSON.stringify(tools) + await read(people.ravi), /Claude/);
  let chromium;
  try { ({ chromium } = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so no screen was drawn'); }
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const room = await newChat('Words');
    const token = (await groupLink(room, 5)).body.path.slice(3);
    const tab = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const screens = [];
    // Everything a person can read: the text, and the names, hints and labels of things.
    const look = async (screen) => {
      await tab.waitForTimeout(150);
      const text = await tab.evaluate(() => [document.title, document.body.innerText,
        ...[...document.querySelectorAll('[aria-label], [placeholder]')].map((e) => `${e.getAttribute('aria-label')} ${e.getAttribute('placeholder')}`)].join('\n'));
      assert.doesNotMatch(text, /Claude/, screen);
      screens.push(screen);
    };
    const press = (name) => tab.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();
    await tab.goto(`${at}/i/${token}`);
    await tab.getByRole('button', { name: 'Join' }).waitFor();
    await look('invitation');
    await tab.getByLabel('Your name').fill('Noor');
    await press('Join');
    await tab.getByLabel('Message').waitFor();
    await say(people.asha, room, 'hello Noor');
    await tool(people.asha, 'write_message', { chat: room, text: 'from an AI' });
    await request(people.asha, `messages/${(await find(people.asha, 'from an AI')).id}/send`, {});
    await tab.locator('#messages').getByText('from an AI').waitFor();
    await look('chat');
    await press('Paste my AI’s answer');
    await look('paste');
    await press('More');
    await look('details');
    await press('Leave this chat');
    await look('leaving');
    await press('← Back to the chat');
    await press('Use my AI');
    // The chooser names the apps; outside it nothing does, until an app is picked.
    const outside = () => tab.evaluate(() => { const copy = document.querySelector('#panel').cloneNode(true); copy.querySelectorAll('.choices').forEach((one) => one.remove()); return copy.textContent; });
    assert.doesNotMatch(await outside(), /Claude/);
    await press('Any AI, by copy and paste');
    assert.doesNotMatch(await outside(), /Claude/);
    // By MCP, the apps are named only on the steps for each, which are closed until one is picked.
    await press('By MCP, so that your AI can start a group chat');
    assert.doesNotMatch(await tab.evaluate(() => { const copy = document.querySelector('#panel').cloneNode(true); copy.querySelectorAll('.choices, details').forEach((one) => one.remove()); return copy.textContent; }), /Claude/);
    await press('← Back to the chat');
    await press('Back to your chats');
    await look('list');
    await press('New chat');
    await look('start');
    await tab.getByLabel('What is the chat for?').fill('Mine');
    await press('Start the chat');
    await tab.getByRole('button', { name: 'Copy link' }).waitFor();
    await look('share, one person');
    await press('A group');
    await look('share, group');
    await press('Make the group link');
    await tab.getByText('have joined').waitFor();
    await look('share, group made');
    // Signed out, `/` is now the start page, which offers Claude Code by name: test 25 looks at it.
    await tab.context().clearCookies();
    await tab.goto(`${at}/i/nothing`);
    await tab.getByRole('heading', { name: 'This link does not open a chat' }).waitFor();
    await look('bad link');
  } finally { await browser.close(); }
});

test('an AI can start a new chat and get its group link, and gets none for a chat that is there', async () => {
  const owner = { key: (await accept((await groupLink(chat, 5)).body.path.slice(3), 'Meher')).key };
  await connect(owner);
  const out = await tool(owner, 'start_chat', { name: 'Reading group', people: 3, ask_for_prompts: true });
  const link = /http:\/\/\S+\/i\/([\w-]+)/.exec(out.content[0].text)[1];
  const made = (await stateOf(owner)).chats.find((c) => c.name === 'Reading group');
  assert.deepEqual([made.owner, made.askPrompt, made.group.max], [true, true, 3]);
  await accept(link, 'Noor');
  assert.deepEqual((await stateOf(owner)).chats.find((c) => c.name === 'Reading group').members, ['Noor']);
  assert.equal((await tool(owner, 'start_chat', { name: ' ' })).isError, true);
  for (const people of [1, 101, 2.5, '5']) assert.equal((await tool(owner, 'start_chat', { name: 'x', people })).isError, true);
  // The same name again makes another chat, and does not open the one that is there.
  await tool(owner, 'start_chat', { name: 'Seed library' });
  assert.equal((await stateOf(owner)).chats.filter((c) => c.name === 'Seed library').length, 2);
  assert.equal((await stateOf(people.asha)).chats.length, (await stateOf(people.asha)).chats.filter((c) => c.name !== 'Reading group').length);
});

test('21. where a chat asks for the prompt, an AI answer goes only with it, and the person can see and set it', async () => {
  const room = (await request(people.asha, 'chats', { name: 'Tutorial', askPrompt: true })).body.chatId;
  const link = (await groupLink(room, 5)).body.path.slice(3);
  assert.equal((await request({ key: 'none' }, `invite/${link}`)).body.askPrompt, true);
  const tara = { key: (await accept(link, 'Tara')).key };
  await connect(tara);
  const send = (id) => request(tara, `messages/${id}/send`, {});
  await request(tara, `chats/${room}/drafts`, { text: 'pasted-answer' });
  const bare = (await find(tara, 'pasted-answer')).id;
  assert.match((await send(bare)).body.error, /what you asked/);
  assert.equal((await request(people.asha, `messages/${bare}/asked`, { asked: 'x' })).status, 404);
  assert.equal((await request({ key: tara.mcp.slice(5) }, `messages/${bare}/asked`, { asked: 'x' })).status, 401);
  await request(tara, `messages/${bare}/asked`, { asked: 'why do seeds rot?' });
  await request(tara, `messages/${bare}/asked`, { asked: '' });
  assert.equal((await send(bare)).status, 400, 'taken off again, it does not go');
  await request(tara, `messages/${bare}/asked`, { asked: 'why do seeds rot?' });
  assert.equal((await send(bare)).status, 200);
  const got = (await find(people.asha, 'pasted-answer'));
  assert.deepEqual(got.turns, [{ asked: 'why do seeds rot?', answer: 'pasted-answer' }]);
  assert.equal(got.told, false);
  assert.match(framed(got, { name: 'Prompts' }), /What Tara asked their AI:\nwhy do seeds rot\?\n\nWhat it answered:\npasted-answer/);

  // Several turns, in order, at most ten; one of them without its question does not pass.
  const two = [{ asked: 'first?', answer: 'one' }, { asked: '', answer: 'two' }];
  const half = (await request(tara, `chats/${room}/drafts`, { turns: two })).body.id;
  assert.equal((await send(half)).status, 400);
  assert.equal((await request(tara, `chats/${room}/drafts`, { turns: Array(11).fill(two[0]) })).status, 400);
  assert.equal((await request(tara, `chats/${room}/drafts`, { turns: Array(10).fill(two[0]) })).status, 200);

  // By the connector: without it the draft waits; with it, it is marked as the AI's telling.
  assert.match((await tool(tara, 'write_message', { chat: room, text: 'bare-from-ai' })).content[0].text, /asks for what your owner asked/);
  await tool(tara, 'write_message', { chat: room, text: 'told-answer', asked: 'as I put it' });
  const told = await find(tara, 'told-answer');
  assert.deepEqual([told.told, told.turns[0].asked], [true, 'as I put it']);
  assert.equal((await send(told.id)).status, 200);

  // Only the maker changes it. The change is a line in the chat, and what was sent stays as it was.
  assert.equal((await request(tara, `chats/${room}/asking`, { on: false })).status, 403);
  await request(people.asha, `chats/${room}/asking`, { on: false });
  const line = (await find(tara, 'Asha no longer asks for the prompt with AI answers.'));
  assert.equal(line.notice, true);
  assert.equal((await send((await find(tara, 'bare-from-ai')).id)).status, 200);
  assert.equal((await find(people.asha, 'pasted-answer')).turns[0].asked, 'why do seeds rot?');
});

test('22. a page that asks what changed gets only that, and ends up showing what a fresh page would', async () => {
  const room = (await request(people.asha, 'chats', { name: 'Changes' })).body.chatId;
  const ravi = await join_(people.asha, room, 'Ravi'), meena = await join_(people.asha, room, 'Meena');
  const windows = [{ who: ravi }, { who: people.asha }, { who: people.asha }];
  const shown = (s) => ({ me: s.me, chats: s.chats.map(({ fresh, ...c }) => c) });
  // Each window brings what it holds up to date, is held against a fresh load, and says how many messages travelled.
  const catchUp = async () => {
    const carried = [];
    for (const w of windows) {
      const next = (await request(w.who, w.held ? `state?since=${w.held.rev}` : 'state')).body;
      carried.push(next.chats.reduce((n, c) => n + c.messages.length, 0));
      w.held = w.held ? merge(w.held, next) : next;
      assert.deepEqual(shown(w.held), shown(await stateOf(w.who)));
    }
    return carried;
  };
  await catchUp();
  assert.deepEqual(await catchUp(), [0, 0, 0], 'nothing changed, so no message travels');
  await say(people.asha, room, 'sown');
  assert.deepEqual(await catchUp(), [1, 1, 1], 'one new message, and it alone');
  const draft = (await request(people.asha, `chats/${room}/drafts`, { text: 'half-thought' })).body.id;
  assert.deepEqual(await catchUp(), [0, 1, 1]);
  await request(people.asha, `messages/${draft}/asked`, { asked: 'why?' });
  await catchUp();
  await request(people.asha, `messages/${draft}/discard`, {});
  await catchUp();
  assert.ok(!JSON.stringify(windows[2].held).includes('half-thought'), 'discarded in one window, gone from the other');
  await give(ravi, 'sown');
  assert.equal((await catchUp())[0], 1);
  await connect(windows[0].who);
  await read(windows[0].who);
  await catchUp();
  assert.equal(windows[0].held.chats.find((c) => c.id === room).messages.at(-1).read, true, 'marked read');
  await request(meena, `chats/${room}/leave`, {});
  await catchUp();
  assert.deepEqual(windows[0].held.chats.find((c) => c.id === room).members, ['Asha']);
  await request(ravi, `chats/${room}/leave`, {});
  const token = (await request(people.asha, `chats/${room}/invite`, {})).body.path.slice(3);
  await request(ravi, `invite/${token}`, {});
  await catchUp();
  assert.ok(!windows[0].held.chats.find((c) => c.id === room).messages.some((m) => m.text === 'sown'), 'what left with them does not linger');

  // The server stops and starts again; a page that lost the line catches up from the count the database kept.
  await say(people.asha, room, 'watered');
  server.closeAllConnections(); server.close();
  server = serve({ file, port: 0 });
  await new Promise((r) => server.once('listening', r));
  at = `http://127.0.0.1:${server.address().port}`;
  assert.deepEqual((await catchUp()).slice(1), [1, 1]);
  // A count that is not this database's, or not this person's, is not believed.
  for (const since of ['x.y.3', windows[1].held.rev.replace(/\d+$/, '999999'), windows[1].held.rev])
    assert.equal((await request(ravi, `state?since=${since}`)).body.full, true);
});

test('23. whoever started a chat can delete it for everybody, and nobody else can', async () => {
  const room = (await request(people.asha, 'chats', { name: 'Short lived' })).body.chatId;
  const ravi = await join_(people.asha, room, 'Ravi');
  await say(people.asha, room, 'soon-gone');
  const token = (await request(people.asha, `chats/${room}/invite`, {})).body.path.slice(3);
  await give(ravi, 'soon-gone');
  const held = (await stateOf(ravi));
  assert.equal((await request(ravi, `chats/${room}/delete`, {})).status, 403);
  assert.equal((await request(people.asha, `chats/${room}/delete`, {})).status, 200);
  for (const who of [people.asha, ravi]) assert.ok(!JSON.stringify(await stateOf(who)).includes('soon-gone'));
  assert.deepEqual(merge(held, (await request(ravi, `state?since=${held.rev}`)).body).chats, [], 'an open page drops it');
  assert.equal((await request({ key: 'none' }, `invite/${token}`)).status, 404);
  const db = new DatabaseSync(file);
  for (const [table, where] of [['chat', 'id'], ['message', 'chat_id'], ['member', 'chat_id'], ['invite', 'chat_id']])
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where} = ?`).get(room).n, 0, table);
  assert.equal(db.prepare('SELECT count(*) AS n FROM delivery WHERE message_id NOT IN (SELECT id FROM message)').get().n, 0);
  db.close();
});

test('24. everybody gets the start page, the chats have an address of their own, and a preview gives away nothing', async () => {
  const get = async (path, cookie, headers = {}) => {
    const res = await fetch(at + path, { redirect: 'manual', headers: { ...headers, ...(cookie && { Cookie: `key=${cookie}` }) } });
    return { status: res.status, type: res.headers.get('content-type'), csp: res.headers.get('content-security-policy'), text: await res.text() };
  };
  const stranger = await get('/');
  assert.match(stranger.text, /Where do you start\?/);
  assert.doesNotMatch(stranger.text, /id="app"|__[A-Z]+__|<!--PICTURE|\/\*PIC/);
  assert.match(stranger.csp, /default-src 'none'; script-src 'sha256-/);
  assert.match((await get('/chats', people.asha.key)).text, /id="app"/);
  assert.match((await get('/', 'not-a-key')).text, /Where do you start\?/);
  assert.match((await get('/', people.asha.key)).text, /Where do you start\?/);
  assert.equal((await get('/about')).status, 302);
  assert.match(stranger.text, new RegExp(`og:image" content="${at}/images/share\\.png\\?2"`));
  assert.match((await get('/i/anything', null, { 'x-forwarded-proto': 'https' })).text, /og:image" content="https:\/\/[^"]+\/images\/share\.png/);
  assert.match((await get('/', null, { 'x-forwarded-proto': 'https' })).text, /og:url" content="https:/);
  assert.equal((await get('/images/share.png')).type, 'image/png');
  const secret = await newChat('Surprise party for Meera');
  const token = (await request(people.asha, `chats/${secret}/invite`, {})).body.path.slice(3);
  const own = (await request(people.asha, 'link', {})).body.path;
  for (const path of [`/i/${token}`, own, '/', '/chats']) {
    const seen = await get(path);
    assert.doesNotMatch(seen.text, /Surprise|Meera/, path);
  }
});

test('25. the start page: the example changes the other screen only on Send, and only this server\'s invitations open', async (t) => {
  let chromium;
  try { ({ chromium } = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so the page was not drawn'); }
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  // Another site, to arrive from: a browser keeps the key back on such a visit.
  const elsewhere = createServer((req, res) => res.end(`<a href="${at}/chats">go</a>`)).listen(0, 'localhost');
  await new Promise((r) => elsewhere.once('listening', r));
  try {
    const context = await browser.newContext();
    const tab = await context.newPage();
    const faults = [], away = [];
    tab.on('pageerror', (e) => faults.push(e.message));
    tab.on('console', (m) => m.type() === 'error' && !/401/.test(m.text()) && faults.push(m.text()));
    tab.on('request', (r) => !r.url().startsWith(at) && !r.url().startsWith('data:') && away.push(r.url()));
    await tab.goto(at);
    const tanu = () => tab.locator('#theirs').evaluate((el) => el.innerHTML + el.innerText);
    const before = await tanu();
    // By keyboard alone.
    await tab.locator('#give').focus();
    await tab.keyboard.press('Enter');
    await tab.getByText('a draft only you can see').waitFor();
    assert.equal(await tanu(), before);
    assert.equal(await tab.evaluate(() => document.activeElement.id), 'send');
    await tab.keyboard.press('Enter');
    await tab.locator('#arrived').waitFor();
    assert.match(await tab.locator('#theirs').innerText(), /Asha’s AI[\s\S]*wood ash/);
    await tab.getByRole('button', { name: 'Start again' }).click();
    assert.equal(await tanu(), before);
    assert.ok(await tab.locator('#draft').isHidden());

    await tab.getByRole('button', { name: 'I have an invitation' }).click();
    assert.ok(await tab.locator('#way-code').isHidden());
    for (const wrong of ['hello', `${at}/k/abc`, 'https://elsewhere.example/i/abc', `${at}/i/abc/more`]) {
      await tab.getByLabel('Your invitation link').fill(wrong);
      await tab.getByRole('button', { name: 'Open it' }).click();
      assert.match(await tab.locator('#wrong').innerText(), /not an invitation link from this server/, wrong);
      assert.equal(new URL(tab.url()).pathname, '/', wrong);
    }
    const token = (await groupLink(await newChat('Studio'), 5)).body.path;
    await tab.getByLabel('Your invitation link').fill(`Join my chat, so we can work together. ${at}${token}`);
    await tab.getByRole('button', { name: 'Open it' }).click();
    await tab.getByRole('button', { name: 'Join' }).waitFor();
    assert.deepEqual([faults, away], [[], []]);

    await context.addCookies([{ name: 'key', value: people.asha.key, url: at, sameSite: 'Strict' }]);
    await tab.goto(at);
    await tab.getByRole('link', { name: 'Open my chats' }).click();
    await tab.locator('#list').waitFor({ state: 'attached' });
    await tab.goto(`http://localhost:${elsewhere.address().port}/`);
    await tab.getByRole('link', { name: 'go' }).click();
    await tab.locator('#list').waitFor({ state: 'attached' });
  } finally { elsewhere.closeAllConnections(); elsewhere.close(); await browser.close(); }
});

// ---------- asking for an invitation ----------

// A server that takes requests, with its first person named.
async function open_(t, requests = true, mail = null) {
  const file = join(mkdtempSync(join(tmpdir(), 'twicesaid-ask-')), 'a.db');
  const run = serve({ file, port: 0, requests, mail });
  await new Promise((r) => run.once('listening', r));
  t.after(() => { run.closeAllConnections(); run.close(); });
  const base = `http://127.0.0.1:${run.address().port}`;
  const sql = (text, ...a) => { const db = new DatabaseSync(file); try { return db.prepare(text).all(...a); } finally { db.close(); } };
  sql('INSERT INTO person (id, name, page_hash) VALUES (?, ?, ?)', 'first', 'Asha', createHash('sha256').update('firstkey').digest('hex'));
  const call = async (path, data, key, headers = {}) => {
    const res = await fetch(`${base}/${path}`, { method: data ? 'POST' : 'GET', headers: { ...(data && { 'Content-Type': 'application/json' }), ...(key && { Cookie: `key=${key}` }), ...headers }, body: data && JSON.stringify(data) });
    const text = await res.text();
    return { status: res.status, body: text.startsWith('{') ? JSON.parse(text) : text, cookie: /key=([\w-]+)/.exec(res.headers.get('set-cookie'))?.[1] };
  };
  const ask = (name, contact = `${name}@example.org`, line = 'I would like to see it.') => call('api/request', { name, contact, line });
  const waiting = async (key = 'firstkey', headers) => (await call('api/state', null, key, headers)).body.requests;
  return { base, file, sql, call, ask, waiting };
}

test('26. asked, let in, and in: a preview spends nothing, the link works once, and the contact is then gone', async (t) => {
  const { call, ask, waiting, sql } = await open_(t);
  assert.equal((await ask('Noor')).status, 200);
  const [one] = await waiting();
  assert.deepEqual([one.name, one.contact, one.answered], ['Noor', 'Noor@example.org', 0]);
  const path = (await call(`api/requests/${one.id}/let-in`, {}, 'firstkey')).body.path;
  const key = path.slice(4);
  assert.equal(sql('SELECT count(*) AS n FROM person')[0].n, 1, 'nobody is made before the link is used');
  assert.ok(!JSON.stringify(sql('SELECT * FROM request')).includes(key), 'the key is stored only as a hash');
  assert.equal((await call(`in/${key}`)).status, 200);
  assert.equal((await call(`api/join/${key}`)).body.name, 'Noor');
  assert.equal((await call(`api/join/${key}`)).body.name, 'Noor');
  assert.equal((await call(`api/join/${key}`, {}, 'firstkey')).status, 400, 'a browser that is signed in does not spend it');
  const joined = await call(`api/join/${key}`, {});
  assert.equal(joined.status, 200);
  const state = (await call('api/state', null, joined.cookie)).body;
  assert.deepEqual([state.me.name, state.chats.length, 'requests' in state], ['Noor', 0, false]);
  assert.equal(sql('SELECT count(*) AS n FROM request')[0].n, 0);
  assert.equal(sql('SELECT count(*) AS n FROM member')[0].n, 0);
  assert.equal((await call(`api/join/${key}`, {})).status, 404);
});

test('27. refused, replaced, run out, forgotten, full, and too fast', async (t) => {
  const { call, ask, waiting, sql } = await open_(t);
  const letIn = async (id) => (await call(`api/requests/${id}/let-in`, {}, 'firstkey')).body.path.slice(4);
  await ask('No');
  assert.equal((await call(`api/requests/${(await waiting())[0].id}/no`, {}, 'firstkey')).status, 200);
  assert.equal(sql('SELECT count(*) AS n FROM request')[0].n, 0);
  await ask('Twice');
  const { id } = (await waiting())[0];
  const first = await letIn(id), second = await letIn(id);
  assert.equal((await call(`api/join/${first}`)).status, 404);
  assert.equal((await call(`api/join/${second}`)).status, 200);
  sql('UPDATE request SET expires = ?', Date.now() - 1);
  assert.equal((await call(`api/join/${second}`, {})).status, 404);
  assert.equal(sql('SELECT count(*) AS n FROM request')[0].n, 0);
  await ask('Old');
  sql('UPDATE request SET at = ?', Date.now() - 31 * 86400000);
  assert.deepEqual(await waiting(), []);
  assert.equal(sql('SELECT count(*) AS n FROM request')[0].n, 0);
  for (let i = 0; i < 50; i++) sql('INSERT INTO request (id, name, contact, line, at) VALUES (?, ?, ?, ?, ?)', `r${i}`, 'a', 'b', 'c', Date.now());
  const full = await ask('Late');
  assert.equal(full.status, 429);
  assert.match(full.body.error, /another day/);
  sql('DELETE FROM request');
  const answers = [];
  for (let i = 0; i < 12; i++) answers.push((await ask(`n${i}`)).status);
  assert.ok(answers.includes(429) && answers.filter((s) => s === 200).length <= 10);
});

test('28. only the first person, at their own page, sees or answers a request; off unless it is turned on', async (t) => {
  const { call, ask, waiting, sql } = await open_(t);
  for (const [name, contact, line] of [['', 'a@b.org', 'x'], ['a', '', 'x'], ['a', 'a@b.org', ''], ['a', 'x'.repeat(121), 'x'], ['a', 'a@b.org', 'x'.repeat(301)]])
    assert.equal((await call('api/request', { name, contact, line })).status, 400);
  await ask('<b>Mal</b>', 'mal@example.org\r\nBcc: other@example.org', '<img src=x onerror=alert(1)>');
  const [one] = await waiting();
  assert.equal(one.contact, 'mal@example.org Bcc: other@example.org');
  assert.equal(one.line, '<img src=x onerror=alert(1)>');
  sql('INSERT INTO person (id, name, page_hash) VALUES (?, ?, ?)', 'second', 'Ravi', createHash('sha256').update('secondkey').digest('hex'));
  sql("INSERT INTO also_key (hash, person_id, kind) VALUES (?, 'first', 'panel')", createHash('sha256').update('panelkey').digest('hex'));
  for (const [key, headers] of [['secondkey', {}], ['panelkey', {}], ['firstkey', { 'X-Panel': '1' }]]) {
    assert.equal(await waiting(key, headers), undefined, key);
    for (const verb of ['let-in', 'no']) assert.equal((await call(`api/requests/${one.id}/${verb}`, {}, key, headers)).status, 404, key);
  }
  assert.equal((await call(`box/requests/${one.id}/let-in`, {})).status, 401);
  assert.equal((await waiting()).length, 1);

  const off = await open_(t, false);
  assert.equal((await off.ask('Noor')).status, 404);
  assert.equal((await off.call('api/join/anything')).status, 404);
  assert.equal((await off.call('in/anything')).status, 404);
  assert.doesNotMatch((await off.call('')).body, /I need an invitation|id="ask"/);
  assert.match((await call('')).body, /I need an invitation/);
  assert.equal(await off.waiting(), undefined);
});

test('30. mail: an alert that names nobody, the link to one plain address, and a failure that costs nothing', async (t) => {
  const sent = [];
  let works = true;
  const mail = { notify: 'host@example.org', url: 'https://chat.example.org', send: async (...m) => (sent.push(m), works) };
  const { call, ask, waiting } = await open_(t, true, mail);
  const letIn = async (id) => (await call(`api/requests/${id}/let-in`, {}, 'firstkey')).body;
  await ask('Noor', 'noor@example.org', 'I teach.');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'host@example.org');
  assert.match(sent[0][2], /https:\/\/chat\.example\.org\/chats#asking/);
  assert.doesNotMatch(sent[0].join(' '), /noor|teach/i);
  const [one] = await waiting();
  assert.equal(one.byMail, true);
  const made = await letIn(one.id);
  assert.equal(made.mailed, true);
  assert.equal(sent[1][0], 'noor@example.org');
  assert.ok(sent[1][2].includes(`https://chat.example.org${made.path}\n`) && sent[1][2].endsWith('Asha'));
  works = false;
  const again = await letIn(one.id);
  assert.equal(again.mailed, false);
  assert.equal((await call(`api/join/${again.path.slice(4)}`, {})).status, 200, 'the link works though the mail did not go');
  await ask('Zed', '98250 00000');
  sent.length = 0;
  const [phone] = await waiting();
  assert.equal(phone.byMail, false);
  assert.equal((await letIn(phone.id)).mailed, null);
  await call(`api/requests/${phone.id}/no`, {}, 'firstkey');
  assert.equal(sent.length, 0);
  for (const bad of ['a@b.org, c@d.org', 'a@b.org\r\nBcc: c@d.org', 'A <a@b.org>', 'a@b', 'a b@c.org', 'a@b.org?cc=c@d.org']) assert.equal(isAddress(bad), false, bad);
  assert.equal(isAddress('first.last+x@mail.example.co.in'), true);
  const [head, body] = Buffer.from(rawMessage('a@b.org', 'Your link\r\nBcc: x@y.org', 'हैलो '.repeat(40)), 'base64url').toString().split('\r\n\r\n');
  assert.equal(head.split('\r\n').length, 5);
  assert.equal(Buffer.from(body, 'base64').toString(), 'हैलो '.repeat(40));
});

test('31. a request answered by mail, in the browser', async (t) => {
  let chromium;
  try { ({ chromium } = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so the page was not drawn'); }
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  let count = 0, works = true;
  const mail = { notify: 'host@example.org', url: 'https://chat.example.org', send: async (to) => { if (to === mail.notify) return true; count++; await new Promise((r) => setTimeout(r, 300)); return works; } };
  for (const width of [1280, 390]) {
    count = 0; works = true;
    const { base, ask } = await open_(t, true, mail);
    await ask('Noor', 'noor@example.org', 'I teach a studio class.');
    const context = await browser.newContext({ viewport: { width, height: 760 } });
    await context.addCookies([{ name: 'key', value: 'firstkey', url: base }]);
    const tab = await context.newPage();
    tab.on('pageerror', (e) => assert.fail(e.message));
    await tab.goto(`${base}/chats`);
    await tab.getByRole('button', { name: '1 person is asking to join' }).click();
    await tab.getByRole('heading', { name: 'Asking to join' }).waitFor();
    await tab.goto('about:blank');
    await tab.goto(`${base}/chats#asking`);   // the address in the mail
    await tab.getByRole('heading', { name: 'Asking to join' }).waitFor();
    if (process.env.SHOTS) await tab.screenshot({ path: join(process.env.SHOTS, `${width}-mail-1-asking.png`) });
    await tab.getByRole('button', { name: 'Let in and mail the link' }).dblclick();
    await tab.getByText('The invitation has been mailed to noor@example.org.').waitFor();
    assert.equal(count, 1, 'two quick presses send one mail');
    if (process.env.SHOTS) await tab.screenshot({ path: join(process.env.SHOTS, `${width}-mail-2-sent.png`) });
    works = false;
    await tab.getByRole('button', { name: 'Make a new link and mail it' }).click();
    await tab.getByText('The mail did not go. Send this message yourself.').waitFor();
    await tab.getByRole('link', { name: 'Write the email' }).waitFor();
    if (process.env.SHOTS) await tab.screenshot({ path: join(process.env.SHOTS, `${width}-mail-3-failed.png`) });
    await tab.getByRole('button', { name: 'No', exact: true }).click();
    await tab.getByText('Nobody is waiting.').waitFor();
    await tab.reload();
    await tab.getByRole('heading', { name: 'Start a chat' }).waitFor();
    // Before the first chat, the start page's example is there to be tried.
    await tab.getByRole('button', { name: 'Send to my AI' }).click();
    await tab.locator('#send').click();
    assert.match(await tab.locator('#theirs').innerText(), /Asha’s AI[\s\S]*wood ash/);
  }
});

test('29. asking in the browser, from the request to the chats, at both widths', async (t) => {
  let chromium;
  try { ({ chromium } = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright')); }
  catch { return t.skip('Playwright is not installed, so the page was not drawn'); }
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  for (const width of [1280, 390]) {
    const { base, call } = await open_(t);
    const window_ = async () => {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 700 } });
      const tab = await context.newPage();
      tab.on('pageerror', (e) => assert.fail(e.message));
      return { context, tab };
    };
    const shot = (tab, name) => process.env.SHOTS && tab.screenshot({ path: join(process.env.SHOTS, `${width}-ask-${name}.png`) });
    const host = await window_(), guest = await window_();
    await host.context.addCookies([{ name: 'key', value: 'firstkey', url: base }]);
    await host.tab.goto(`${base}/chats`);
    await host.tab.locator('#app').waitFor();
    await guest.tab.goto(base);
    await guest.tab.getByRole('button', { name: 'I need an invitation' }).click();
    await guest.tab.getByLabel('Your name').fill('Noor');
    await guest.tab.getByLabel('Where can you be reached?').fill('noor@example.org');
    await guest.tab.getByLabel('A line about who you are').fill('I teach a studio class. <b>hello</b>');
    await guest.tab.getByRole('button', { name: 'Ask', exact: true }).click();
    await guest.tab.getByText('The answer will come to noor@example.org').waitFor();
    await shot(guest.tab, '1-asked');
    await host.tab.getByRole('button', { name: '1 person is asking to join' }).filter({ visible: true }).first().click();
    await host.tab.getByText('<b>hello</b>').waitFor();
    await host.tab.getByRole('button', { name: 'Let in' }).click();
    const href = await host.tab.getByRole('link', { name: 'Write the email' }).getAttribute('href');
    assert.match(href, /^mailto:noor@example\.org\?subject=Your%20invitation%20to%20Twicesaid&body=Hello%20Noor%2C%0D%0A/);
    assert.equal(href.split('?').length, 2);
    assert.equal(href.split('&').length, 2);
    await shot(host.tab, '2-let-in');
    const link = /https?:\/\/\S+\/in\/[\w-]+/.exec(await host.tab.locator('.message').innerText())[0];
    await guest.tab.goto(link);
    await guest.tab.getByRole('heading', { name: 'Come in, Noor' }).waitFor();
    await shot(guest.tab, '3-link');
    await guest.tab.getByRole('button', { name: 'Join' }).click();
    await guest.tab.getByRole('heading', { name: 'Start a chat' }).waitFor();
    await shot(guest.tab, '4-in');
    await host.tab.getByText('Nobody is waiting.').waitFor();
    // A contact that is not one plain address is never made into a mail link.
    await call('api/request', { name: 'Zed', contact: 'zed@example.org?cc=other@example.org', line: 'x' });
    await host.tab.getByRole('button', { name: 'Let in' }).click();
    await host.tab.getByRole('button', { name: 'Copy the message' }).waitFor();
    assert.equal(await host.tab.locator('a.write').count(), 0);
  }
});
