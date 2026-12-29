// Takes the pictures of the numbered steps on the start page, from the real pages, with made-up people.
//   node images/steps.mjs      (Node 24, Chrome, cwebp, and Playwright installed globally)
import { execFileSync, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { serve } from '../server.mjs';

const { chromium } = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright');
const temp = mkdtempSync(join(tmpdir(), 'steps-')), file = join(temp, 'steps.db');
const server = serve({ file, port: 0 });
await new Promise((r) => server.once('listening', r));
const at = `http://127.0.0.1:${server.address().port}`, shown = 'https://twicesaid.prayasabhinav.net';
const db = new DatabaseSync(file);
db.prepare('INSERT INTO person (id, name, page_hash) VALUES (?, ?, ?)').run('p1', 'Asha', createHash('sha256').update('asha').digest('hex'));
db.close();
const api = async (key, path, data) => {
  const res = await fetch(`${at}/api/${path}`, { method: 'POST', headers: { Cookie: `key=${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return { ...(await res.json()), key: /key=([\w-]+)/.exec(res.headers.get('set-cookie'))?.[1] };
};
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const open = async (key, path) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 500 }, deviceScaleFactor: 2 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  if (key) await context.addCookies([{ name: 'key', value: key, url: at }]);
  await context.addInitScript(() => { localStorage.setItem('how-offered', 'true'); localStorage.setItem('tips', JSON.stringify({ draft: true, message: true, group: true })); });
  const tab = await context.newPage();
  await tab.goto(at + path);
  await tab.waitForLoadState('networkidle').catch(() => {});
  return tab;
};
const named = (tab, name) => tab.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
// A ring goes round what the step says to press, and this copy's own address is shown as the public one.
const shot = async (tab, name, ringed) => {
  if (ringed) {
    await ringed.scrollIntoViewIfNeeded();
    await ringed.evaluate((el) => { el.style.outline = '4px solid #d6321a'; el.style.outlineOffset = '3px'; });
  }
  await tab.evaluate(([at, shown]) => {
    document.activeElement?.blur();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) walk.currentNode.data = walk.currentNode.data.replaceAll(at, shown);
  }, [at, shown]);
  await tab.waitForTimeout(300);
  const png = join(temp, `${name}.png`);
  await tab.screenshot({ path: png });
  execFileSync('cwebp', ['-quiet', '-q', '82', png, '-o', join(import.meta.dirname, `../public/steps/${name}.webp`)]);
};

const { chatId } = await api('asha', 'chats', { name: 'Seed library' });
const invite = (await api('asha', `chats/${chatId}/invite`, {})).path;

const guest = await open(null, invite);
await guest.getByLabel('Your name').fill('Tanu');
await shot(guest, 'join', named(guest, 'Join'));
const tanu = (await api('nobody', `invite/${invite.slice(3)}`, { name: 'Tanu' })).key;

const starter = await open('asha', '/chats');
await named(starter, 'New chat').or(starter.getByRole('button', { name: 'Back to your chats' })).first().click();
if (!(await starter.getByLabel('What is the chat for?').isVisible())) await named(starter, 'New chat').click();
await starter.getByLabel('What is the chat for?').fill('Seed library');
await shot(starter, 'start', named(starter, 'Start the chat'));

const host = await open('asha', '/chats');
await named(host, 'Invite').click();
await named(host, 'A group').click();
await named(host, 'Make the group link').click();
await named(host, 'Copy link').waitFor();
await shot(host, 'invite', named(host, 'Copy link'));

await api(tanu, `chats/${chatId}/messages`, { text: 'The beans from last year went soft. How should we keep seed dry this time?' });
const asha = await open('asha', '/chats');
await asha.locator('#messages').getByText('went soft').waitFor();
await shot(asha, 'copy', named(asha, 'Copy for my AI'));

const paste = await open('asha', '/chats');
await named(paste, 'Paste my AI’s answer').click();
await paste.locator('#turns .q').fill('How do I keep bean seed dry through the rains?');
await paste.locator('#turns .a').fill('Dry it in shade until it snaps when bent.');
await shot(paste, 'paste', named(paste, 'Make it a draft'));

await named(paste, 'Make it a draft').click();
const draft = await open('asha', '/chats');
await draft.locator('#messages').getByText('a draft only you can see').waitFor();
await shot(draft, 'send', named(draft, 'Send'));

const mcp = await open('asha', '/chats');
await named(mcp, 'Use my AI').click();
await mcp.getByRole('button', { name: /^By MCP/ }).click();
await shot(mcp, 'mcp', named(mcp, 'Make my address'));

await browser.close();
server.closeAllConnections();
server.close();
console.log('steps drawn');
