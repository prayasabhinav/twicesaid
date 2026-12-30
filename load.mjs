// node load.mjs
// A made-up group of 40, who send 200 messages. What it weighs, gzip level 4 as nginx sends it.
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { asha, at, chatId, joined } from './images/practice.mjs';

const words = readFileSync(new URL('./README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const { path } = await asha.call(`chats/${chatId}/invite`, { group: 39 });
const people = [asha];
for (let i = 1; i < 40; i++) people.push(await joined(path, `Person ${i}`));
// Every message makes each of the 40 pages ask again, once, for what changed since.
const get = async (since) => (await fetch(`${at}/api/state${since ? `?since=${since}` : ''}`, { headers: { Cookie: `key=${people[1].key}` } })).text();
const sent = (text) => gzipSync(text, { level: 4 }).length;
let total = 0, rev = JSON.parse(await get()).rev;
for (let n = 1; n <= 200; n++) {
  const from = (n * 997) % (words.length - 900), who = people[n % 40];
  if (n % 3) await who.call(`chats/${chatId}/messages`, { text: words.slice(from, from + 160) });   // two short messages to every long AI answer
  else await who.call(`messages/${(await who.call(`chats/${chatId}/drafts`, { text: words.slice(from, from + 900) })).id}/send`, {});
  const news = await get(rev);
  total += sent(news) * 40;
  rev = JSON.parse(news).rev;
}
console.log('one page opened at the end:', Math.round(sent(await get()) / 1024), 'KB');
console.log('whole session, 40 people, 200 messages:', (total / 1048576).toFixed(1), 'MB');
const page = await (await fetch(`${at}/chats`, { headers: { Cookie: `key=${asha.key}` } })).text();
console.log('the page:', Math.round(Buffer.byteLength(page) / 1024), 'KB, compressed', Math.round(sent(page) / 1024), 'KB');
const idle = sent(await get(rev));
console.log('an open panel with nothing new, asking every 2 seconds:', (idle * 1800 / 1048576).toFixed(1), 'MB an hour');
process.exit();
