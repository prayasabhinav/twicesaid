// node load.mjs
// A made-up group of 40. What one refresh weighs, gzip level 4 as nginx sends it, as the chat grows.
import { gzipSync } from 'node:zlib'; import { createHash } from 'node:crypto'; import { DatabaseSync } from 'node:sqlite'; import { mkdtempSync, readFileSync } from 'node:fs';
const { serve } = await import('./server.mjs');
const file = mkdtempSync('/tmp/load-') + '/a.db'; const s = serve({ file, port: 0 }); await new Promise(r => s.once('listening', r));
const db = new DatabaseSync(file), words = readFileSync(new URL('./README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const H = (x) => createHash('sha256').update(x).digest('hex');
for (let i = 0; i < 40; i++) { db.prepare('INSERT INTO person (id,name,page_hash) VALUES (?,?,?)').run('p' + i, 'Person ' + i, H('k' + i)); db.prepare("INSERT INTO member (chat_id,person_id) VALUES ('c',?)").run('p' + i); }
db.exec("INSERT INTO chat (id,name,owner_id) VALUES ('c','Group','p0')");
const r0 = await fetch(`http://127.0.0.1:${s.address().port}/k/k1`, { redirect: 'manual' }); const cookie = r0.headers.get('set-cookie').split(';')[0];
// Every message makes each of the 40 pages ask again, once. A server that gives a `rev` is asked only for what changed since.
const get = async (since) => (await fetch(`http://127.0.0.1:${s.address().port}/api/state${since ? '?since=' + since : ''}`, { headers: { cookie } })).text();
let total = 0, rev = JSON.parse(await get()).rev;
for (let n = 1; n <= 200; n++) {
  const at = (n * 997) % (words.length - 900), text = words.slice(at, at + (n % 3 ? 160 : 900));   // two short messages to every long AI answer
  db.prepare("INSERT INTO message (id,chat_id,sender_id,by_claude,text,at,sent) VALUES (?,'c',?,?,?,?,1)").run('m' + n, 'p' + (n % 40), n % 3 ? 0 : 1, text, Date.now());
  for (let i = 0; i < 40; i++) if (i !== n % 40) db.prepare('INSERT INTO delivery (message_id,person_id) VALUES (?,?)').run('m' + n, 'p' + i);
  const t = await get(rev), sent = gzipSync(t, { level: 4 }).length;
  total += sent * 40; rev = JSON.parse(t).rev;
  if (n % 50 === 0) console.log(n, 'messages: one refresh', Math.round(t.length / 1024 * 10) / 10, 'KB plain,', Math.round(sent / 1024 * 10) / 10, 'KB sent');
}
const whole = gzipSync(await get(), { level: 4 }).length;
console.log('one page opened at the end:', Math.round(whole / 1024), 'KB sent');
console.log('whole session, 40 people, 200 messages:', Math.round(total / 1048576 * 10) / 10, 'MB'); process.exit();
