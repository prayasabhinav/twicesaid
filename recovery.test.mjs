// A page that loses its connection catches up by itself. Drawn in Chrome, so skipped where Playwright is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { serve } from './server.mjs';
import { newKey, newSelf, seal, sealSigned } from './client.mjs';

let chromium;
try { ({ chromium } = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright')); } catch {}
const skip = chromium ? false : 'Playwright is not installed';

// Two made-up people in one chat, on a server that can be stopped and started again on the same port.
async function chat(t) {
  const file = join(mkdtempSync(join(tmpdir(), 'recovery-')), 'a.db');
  let server, browser, db, port = 0;
  const start = async () => { server = serve({ file, port }); await new Promise((r) => server.once('listening', r)); port = server.address().port; };
  const stop = () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  t.after(async () => { await browser?.close(); db?.close(); await stop(); });
  await start();
  db = new DatabaseSync(file);
  const key = newKey(), own = { p1: newKey(), p2: newKey() };
  const people = { p1: await newSelf(own.p1, 'Asha'), p2: await newSelf(own.p2, 'Ravi') };
  db.prepare("INSERT INTO chat (id, name, owner_id, ask_prompt) VALUES ('c', ?, ?, 0)").run(await seal(key, ['chat name', 'c'], 'Seeds'), people.p1.id);
  for (const [link, { id, name, seed, record }] of Object.entries(people)) {
    db.prepare('INSERT INTO person (id, name, page_hash) VALUES (?, ?, ?)').run(id, record, createHash('sha256').update(link).digest('hex'));
    db.prepare("INSERT INTO member (chat_id, person_id, key) VALUES ('c', ?, ?)").run(id, await seal(own[link], ['chat key', 'c'], key));
    db.prepare("INSERT INTO called (chat_id, person_id, name) VALUES ('c', ?, ?)").run(id, await sealSigned(key, seed, ['name', 'c', id], name));
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const open = async (id) => {
    const context = await browser.newContext({ viewport: { width: 1000, height: 800 } }), page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/k/${id}#${own[id]}`);
    await page.locator('#messages').waitFor();
    return { context, page };
  };
  const say = async ({ page }, text) => {
    await page.locator('#box').fill(text);
    await page.locator('#box').locator('xpath=ancestor::form').getByRole('button', { name: 'Send', exact: true }).click();
  };
  // The messages on a page, each once and in order.
  const shows = async ({ page }, want) => {
    const until = Date.now() + 15000, got = () => page.evaluate(() => document.getElementById('messages').innerText.match(/line-\d+/g) ?? []);
    while (JSON.stringify(await got()) !== JSON.stringify(want) && Date.now() < until) await page.waitForTimeout(100);
    assert.deepEqual(await got(), want);
  };
  return { db, key, people, open, say, shows, start, stop, port: () => port };
}

test('after the network drops and returns, and after a restart, a page shows each message once', { skip }, async (t) => {
  const { open, say, shows, start, stop } = await chat(t);
  const asha = await open('p1'), ravi = await open('p2');
  await say(asha, 'line-1');
  await shows(ravi, ['line-1']);
  await ravi.context.setOffline(true);
  await say(asha, 'line-2');
  await say(asha, 'line-3');
  await shows(asha, ['line-1', 'line-2', 'line-3']);
  await ravi.context.setOffline(false);
  await shows(ravi, ['line-1', 'line-2', 'line-3']);
  await stop();
  await start();
  await asha.page.waitForTimeout(4000);
  await say(asha, 'line-4');
  await shows(ravi, ['line-1', 'line-2', 'line-3', 'line-4']);
});

test('after a spell of error pages, as during a deploy, a page catches up with nobody writing', { skip }, async (t) => {
  const { db, key, people, open, shows, start, stop, port } = await chat(t);
  const asha = await open('p1');
  await stop();
  const bad = createServer((req, res) => { res.statusCode = 502; res.end('<h1>502</h1>'); }).listen(port());
  await asha.page.waitForTimeout(7000);
  bad.closeAllConnections();
  await new Promise((r) => bad.close(r));
  await start();
  db.prepare("INSERT INTO message (id, chat_id, sender_id, by_claude, notice, sealed, at, sent) VALUES ('m', 'c', ?, 0, 0, ?, 1, 1)").run(people.p1.id, await sealSigned(key, people.p1.seed, ['message', 'c', 'm', people.p1.id, 0, 0], { text: 'line-9' }));
  await shows(asha, ['line-9']);
});
