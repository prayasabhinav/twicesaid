// Draws every picture in this folder from the program itself, with made-up people. Run it again after renaming.
//   node images/make.mjs      (Node 24, Chrome, ffmpeg, and Playwright installed globally)
import { execFileSync, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { serve } from '../server.mjs';

const { chromium } = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright');
const out = (name) => join(import.meta.dirname, name);
const read = (path) => readFileSync(new URL(path, import.meta.url));
const page = read('../public/index.html').toString();
const NAME = /<title>(.*?)<\/title>/.exec(page)[1];
const fonts = [['Gabarito', 'gabarito', '400 700'], ['Red Hat Mono', 'redhatmono', '400 600']]
  .map(([family, file, weight]) => `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${read(`../public/fonts/${file}.woff2`).toString('base64')}) format('woff2')}`).join('');

const browser = await chromium.launch({ channel: 'chrome', headless: true });

// ---------- the four drawn scenes, each as a file that stands alone ----------

const style = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
const rules = [/:root \{[\s\S]*?\}/.exec(style)[0], ...style.split('\n').filter((l) => l.startsWith('.pic'))].join('\n');
const template = /<template id="picture">([\s\S]*?)<\/template>/.exec(page)[1].trim();
const tab = await browser.newPage();
await tab.setContent(template);
for (const n of ['1', '2', '3', '4']) {
  const svg = await tab.evaluate(([template, n]) => {
    document.body.innerHTML = template;
    const pic = document.querySelector('svg');
    for (const g of pic.querySelectorAll('g[data-s]')) if (!g.dataset.s.includes(n)) g.remove();
    pic.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    pic.setAttribute('viewBox', '-10 -10 360 364');
    pic.setAttribute('width', '360');
    pic.setAttribute('height', '364');
    pic.dataset.scene = n;
    return new XMLSerializer().serializeToString(pic);
  }, [template, n]);
  writeFileSync(out(`scene-${n}.svg`), svg.replace(/(<svg[^>]*>)/, `$1<style>${fonts}\n${rules}</style><rect x="-10" y="-10" width="360" height="364" rx="18" fill="#fbfaf6"/>`));
}

// ---------- the banner and the share picture ----------

const person = (x, y, fill) => `<circle cx="${x}" cy="${y}" r="24" fill="${fill}" stroke="#15151c" stroke-width="3"/><path d="M${x - 42} ${y + 68}c0-26 18-38 42-38s42 12 42 38z" fill="${fill}" stroke="#15151c" stroke-width="3"/>`;
const mark = (x, y) => `<path d="M${x} ${y}h44a12 12 0 0 1 12 12v32a12 12 0 0 1-12 12h-32a12 12 0 0 1-12-12z" fill="#fff899" stroke="#00087a" stroke-width="3"/><text x="${x + 28}" y="${y + 38}" text-anchor="middle" font-family="Red Hat Mono" font-weight="600" font-size="26" fill="#00087a">AI</text>`;
const seat = (x, y, fill) => `${person(x, y, fill)}<path d="M${x + 42} ${y + 46}h30" stroke="#00087a" stroke-width="4" stroke-dasharray="8 7"/>${mark(x + 74, y + 24)}<path d="M${x - 56} ${y + 76}h200" stroke="#15151c" stroke-width="5" stroke-linecap="round"/>`;
const LOGO = /<g[\s\S]*<\/g>/.exec(read('logo.svg').toString())[0];
const card = (height, seatsAt) => `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="${height}" viewBox="0 0 1280 ${height}"><style>${fonts}</style>
<rect width="1280" height="${height}" rx="28" fill="#fbfaf6"/>
<g transform="translate(74 70) scale(1.12)">${LOGO}</g>
<text x="196" y="128" font-family="Gabarito" font-weight="700" font-size="84" fill="#00087a">${NAME}</text>
<text x="72" y="196" font-family="Gabarito" font-weight="600" font-size="38" fill="#15151c">Guided conversations with AI participants.</text>
<text x="72" y="248" font-family="Gabarito" font-size="34" fill="#5b5b66">Each person’s AI answers that person alone.</text>
<text x="72" y="294" font-family="Gabarito" font-size="34" fill="#5b5b66">Nothing passes on until they press Send.</text>
<g transform="translate(0 ${seatsAt})">${seat(150, 30, '#e4e2dc')}${seat(550, 30, '#00087a')}${seat(950, 30, '#e4e2dc')}</g></svg>`;
writeFileSync(out('banner.svg'), card(460, 320));
// The share picture is what a link shows in a message. The two marks of the logo hold the two times an answer is said.
const QUOTE = 'M10 0H26A10 10 0 0 1 36 10V24C36 40 26 50 10 54V42C17 40 21 37 22 32H10A10 10 0 0 1 0 22V10A10 10 0 0 1 10 0Z';
const said = (x, y, fill, lines) => `<path transform="translate(${x} ${y}) scale(8.4)" d="${QUOTE}" fill="${fill}"/>${lines.map((line, i) => `<text x="${x + 34}" y="${y + 86 + i * 54}" font-size="48">${line}</text>`).join('')}`;
const share = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><style>${fonts}</style>
<rect width="1200" height="630" fill="#00087a"/>
<g font-family="Gabarito" font-weight="700" fill="#ffffff"><text x="64" y="138" font-size="80" letter-spacing="-1.6">${NAME}</text>
<g font-size="50" letter-spacing="-.6">${['Talk together,', 'each with your', 'own AI.'].map((line, i) => `<text x="64" y="${442 + i * 56}">${line}</text>`).join('')}</g></g>
<g font-family="Gabarito" font-weight="600" fill="#00087a">${said(500, 88, '#fff899', ['said by', 'your AI,', 'to you'])}${said(830, 88, '#ffad99', ['said by', 'you, to', 'the others'])}</g></svg>`;
await tab.setViewportSize({ width: 1200, height: 630 });
await tab.setContent(`<style>body{margin:0}</style>${share}`);
await tab.evaluate(() => document.fonts.ready);
await tab.screenshot({ path: out('share.png') });

// The plugin's icon, a square.
await tab.setViewportSize({ width: 512, height: 512 });
await tab.setContent(`<style>body{margin:0;background:#fbfaf6}</style><svg width="512" height="512" viewBox="-21 -35 124 124">${LOGO}</svg>`);
await tab.screenshot({ path: out('../panel/.claude-plugin/icon.png') });

// ---------- the real screens ----------

const file = join(mkdtempSync(join(tmpdir(), 'pictures-')), 'pictures.db');
const server = serve({ file, port: 0 });
await new Promise((r) => server.once('listening', r));
const at = `http://127.0.0.1:${server.address().port}`;
const db = new DatabaseSync(file);
db.prepare('INSERT INTO person (id, name, page_hash) VALUES (?, ?, ?)').run('p1', 'Asha', createHash('sha256').update('asha').digest('hex'));
db.close();
const api = async (key, path, data) => {
  const res = await fetch(`${at}/api/${path}`, { method: 'POST', headers: { Cookie: `key=${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return { ...(await res.json()), key: /key=([\w-]+)/.exec(res.headers.get('set-cookie'))?.[1] };
};
const { chatId } = await api('asha', 'chats', { name: 'Seed library' });
const join_ = async (name) => (await api('nobody', `invite/${(await api('asha', `chats/${chatId}/invite`, {})).path.slice(3)}`, { name })).key;
const tanu = await join_('Tanu'), ravi = await join_('Ravi');

const open = async (key, viewport, deviceScaleFactor) => {
  const context = await browser.newContext({ viewport, deviceScaleFactor });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await context.addCookies([{ name: 'key', value: key, url: at }]);
  // Somebody who has used it before: no offers and no pointers in these pictures.
  await context.addInitScript(() => { localStorage.setItem('how-offered', 'true'); localStorage.setItem('tips', JSON.stringify({ draft: true, message: true, group: true })); });
  const tab = await context.newPage();
  await tab.goto(`${at}/chats`);
  await tab.locator('#list').waitFor({ state: 'attached' });
  return tab;
};
const frames = mkdtempSync(join(tmpdir(), 'frames-'));
let count = 0;
const list = [];
const frame = async (tab, seconds) => {
  await tab.waitForTimeout(400);
  const path = join(frames, `${++count}.png`);
  await tab.screenshot({ path });
  list.push(`file '${path}'`, `duration ${seconds}`);
};
const press = (tab, name) => tab.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();

await api(tanu, `chats/${chatId}/messages`, { text: 'The beans from last year went soft. How should we keep seed dry this time?' });
const phone = { width: 390, height: 600 };
const asha = await open('asha', phone, 1);
await asha.locator('#messages').getByText('went soft').waitFor();
await frame(asha, 2.5);
await press(asha, 'Copy for my AI');
await frame(asha, 2);
await press(asha, 'Paste my AI’s answer');
await asha.locator('#turns .q').fill('How should we keep bean seed dry through the rains?');
await asha.locator('#turns .a').fill('Dry it in shade until it snaps when bent. Store it in a lidded steel tin with a little wood ash, and look at it once a month.');
await frame(asha, 3);
await press(asha, 'Make it a draft');
await asha.getByText('a draft only you can see').waitFor();
await frame(asha, 3);
await press(asha, 'Send');
await asha.getByText('a draft only you can see').waitFor({ state: 'detached' });
const tanuPage = await open(tanu, phone, 1);
await tanuPage.locator('#messages').getByText('wood ash').waitFor();
await frame(tanuPage, 4);
writeFileSync(join(frames, 'list.txt'), [...list, list.at(-2)].join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'),
  '-vf', 'split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none', '-fps_mode', 'vfr', '-loop', '0', out('question-and-answer.gif')]);

await api(ravi, `chats/${chatId}/messages`, { text: 'I have two empty tins. I can bring them on Sunday.' });
await api('asha', `chats/${chatId}/drafts`, { text: 'A list with four columns will do: seed, who has it, how much, and the month it was saved.', asked: 'What should our seed list hold?' });
const desk = await open('asha', { width: 900, height: 900 }, 2);
await desk.locator('#messages').getByText('two empty tins').waitFor();
await desk.waitForTimeout(500);
await desk.screenshot({ path: out('screen-desk.png') });
const small = await open(tanu, { width: 390, height: 780 }, 2);
await small.locator('#messages').getByText('two empty tins').waitFor();
await small.waitForTimeout(500);
await small.screenshot({ path: out('screen-phone.png') });
const starter = await open('asha', { width: 390, height: 780 }, 2);
await press(starter, 'Invite');
await starter.getByRole('button', { name: 'Copy link' }).waitFor();
await starter.waitForTimeout(400);
await starter.screenshot({ path: out('screen-invite.png') });

await browser.close();
server.closeAllConnections();
server.close();
console.log('pictures drawn');
