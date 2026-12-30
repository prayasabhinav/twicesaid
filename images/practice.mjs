// A practice server with made-up people, for the pictures and for load.mjs. Each person has their own key, as in a browser.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { locksFor } from '../client.mjs';
import { serve } from '../server.mjs';

const file = join(mkdtempSync(join(tmpdir(), 'practice-')), 'practice.db');
export const server = serve({ file, port: 0 });
await new Promise((r) => server.once('listening', r));
export const at = `http://127.0.0.1:${server.address().port}`;

export function person(key) {
  const who = { key, own: null };
  who.call = locksFor(async (path, data) => {
    const res = await fetch(`${at}/api/${path}`, { method: data ? 'POST' : 'GET', headers: { Cookie: `key=${who.key}`, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) });
    who.key = /key=([\w-]+)/.exec(res.headers.get('set-cookie'))?.[1] ?? who.key;
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    return out;
  }, null, (own) => { who.own = own; });
  return who;
}
const db = new DatabaseSync(file);
db.prepare('INSERT INTO person (id, name, page_hash) VALUES (?, ?, ?)').run('p1', '', createHash('sha256').update('asha').digest('hex'));
db.close();
export const asha = person('asha');
await asha.call('me', { name: 'Asha' });
export const { chatId } = await asha.call('chats', { name: 'Seed library' });
export async function joined(path, name) {
  const who = person('nobody');
  await who.call(`invite/${path.slice(3)}`, { name });
  return who;
}
