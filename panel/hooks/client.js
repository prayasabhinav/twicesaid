// What a person's own device does, so that the server holds only what it cannot read.
// The chat page, the Claude Code panel and connector.mjs all use this one file. The cipher is AES-256-GCM.
//
// Two kinds of key, each 32 random bytes, and neither is ever sent to the server:
//   a person's own key   locks their name, their drafts, and their copy of each chat's key. It travels after the # of their own link.
//   a chat's key         locks the chat's name, the names in it and its messages. It travels after the # of an invitation.
// A browser does not send what follows a # to the server.

const MAX_TEXT = 7000, MAX_TURNS = 10, MAX_WHOLE = 40000, BLOCK = 256;
const encode = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); };
const decode = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const random = (n) => encode(crypto.getRandomValues(new Uint8Array(n)));
const newId = () => random(9);
export const newKey = () => random(32);
export const isKey = (text) => /^[\w-]{43}$/.test(text ?? '');

// AES-256-GCM from the platform. Claude Code's mods have no such cipher, so the panel hands over another through useCipher.
const importKey = (key, use) => crypto.subtle.importKey('raw', key, 'AES-GCM', false, [use]);
let cipher = {
  encrypt: async (key, iv, additionalData, bytes) => new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, await importKey(key, 'encrypt'), bytes)),
  decrypt: async (key, iv, additionalData, bytes) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, await importKey(key, 'decrypt'), bytes)),
};
export const useCipher = (other) => { cipher = other; };
// `about` says what is locked and where it belongs. It is not secret, but nothing opens if it was put anywhere else.
const bound = (about) => new TextEncoder().encode(JSON.stringify(['twicesaid 1', ...about]));
export async function seal(key, about, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), plain = new TextEncoder().encode(JSON.stringify(value));
  const padded = new Uint8Array(Math.ceil(plain.length / BLOCK) * BLOCK).fill(32);   // spaces, so that the size tells the length only roughly
  padded.set(plain);
  const locked = await cipher.encrypt(decode(key), iv, bound(about), padded);
  const whole = new Uint8Array(12 + locked.length);
  whole.set(iv);
  whole.set(locked, 12);
  return encode(whole);
}
export async function open(key, about, sealed) {
  const whole = decode(sealed);
  return JSON.parse(new TextDecoder().decode(await cipher.decrypt(decode(key), whole.slice(0, 12), bound(about), whole.slice(12))));
}

export const oneLine = (s) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029"<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
const badText = (text) => typeof text !== 'string' || !text.trim() ? 'The message is empty.' : text.length > MAX_TEXT ? `A message holds at most ${MAX_TEXT} characters.` : null;
const refuse = (words, status = 400) => { throw Object.assign(new Error(words), { status }); };

// What an AI's draft holds, from pairs of {asked, answer}. The answers are also the message's text.
function parts(turns, told = false) {
  if (!Array.isArray(turns) || !turns.length || turns.length > MAX_TURNS) refuse(`An answer holds from 1 to ${MAX_TURNS} turns.`);
  const clean = turns.map((t) => ({ asked: typeof t?.asked === 'string' ? t.asked.trim() : '', answer: t?.answer }));
  const problem = clean.map((t) => badText(t.answer) || (t.asked && badText(t.asked))).find(Boolean)
    || (JSON.stringify(clean).length > MAX_WHOLE ? `Together they are too long. The limit is ${MAX_WHOLE} characters.` : null);
  if (problem) refuse(problem);
  const asked = clean.some((t) => t.asked);
  return { text: clean.map((t) => t.answer).join('\n\n'), turns: asked ? clean : null, told: asked && told };
}
// What another person's device locked is still only their word: take the shape that is expected, and nothing else.
const shape = (v) => ({ text: String(v?.text ?? ''), told: !!v?.told,
  turns: Array.isArray(v?.turns) ? v.turns.map((t) => ({ asked: String(t?.asked ?? ''), answer: String(t?.answer ?? '') })) : null });
const CLOSED = { text: 'This message could not be opened on this device.', told: false, turns: null };

// raw(path, data) asks the server and returns its JSON. The function that comes back is called the same way, with plain words in and out.
// own: this person's own key, or null. keep(key) is told of one made here, to be stored on this device.
export function locksFor(raw, own = null, keep = () => {}) {
  let me = { id: '', name: '' };
  const keys = new Map(), titles = new Map(), called = new Map(), chats = new Map(), drafts = new Map();
  const about = (chatId, m) => ['message', chatId, m.id, m.sender, m.byAI ? 1 : 0, m.notice ? 1 : 0];
  const adopt = (key) => { own = key; keep(key); };

  async function whoAmI(row) {
    me = { id: row.id, name: '' };
    if (!row.name) return;
    try { me.name = oneLine(await open(own, ['me', row.id], row.name)); }
    catch { refuse('This device does not hold the key to your chats.', 'locked'); }
  }
  async function namesIn(chatId, key, people) {
    const names = new Map(), used = new Map(), known = called.get(chatId) ?? new Map();
    called.set(chatId, known);
    for (const p of people) {
      if (p.name) known.set(p.id, await open(key, ['name', chatId, p.id], p.name).then(oneLine, () => 'Somebody'));
      const name = known.get(p.id);
      const n = (used.get(name.toLowerCase()) ?? 0) + 1;   // the server cannot see that two names are the same, so they are told apart here
      used.set(name.toLowerCase(), n);
      names.set(p.id, n > 1 ? `${name} (${n})` : name);
    }
    return names;
  }
  async function readChat({ key, name, people, ...c }) {
    if (!keys.has(c.id)) keys.set(c.id, await open(own, ['chat key', c.id], key));
    const k = keys.get(c.id), names = await namesIn(c.id, k, people);
    if (name) titles.set(c.id, oneLine(await open(k, ['chat name', c.id], name)));
    chats.set(c.id, { askPrompt: c.askPrompt });
    const messages = await Promise.all(c.messages.map(async ({ sealed, sender, missed, ...m }) => {
      const said = shape(await (m.draft ? open(own, ['draft', c.id, m.id], sealed) : open(k, about(c.id, { ...m, sender }), sealed)).catch(() => CLOSED));
      if (m.draft) drafts.set(m.id, { chatId: c.id, byAI: m.byAI, ...said });
      return { ...m, ...said, from: names.get(sender) ?? 'Somebody', mine: sender === me.id, missed: missed.map((id) => names.get(id) ?? 'Somebody') };
    }));
    return { ...c, name: titles.get(c.id), members: people.filter((p) => p.here && p.id !== me.id).map((p) => names.get(p.id)), messages };
  }
  async function state(path) {
    const s = await raw(path);
    // An answer about what changed leaves out the names and keys sent before. If they are not held here any more, ask for everything.
    const lacks = (c) => !(c.key || keys.has(c.id)) || !(c.name || titles.has(c.id)) || c.people.some((p) => !p.name && !called.get(c.id)?.has(p.id));
    if (path !== 'state' && s.chats.some(lacks)) return state('state');
    await whoAmI(s.me);
    return { ...s, me: { ...s.me, name: me.name }, chats: await Promise.all(s.chats.map(readChat)) };
  }
  const chatKey = async (id) => { if (!keys.has(id)) await state('state'); return keys.get(id) ?? refuse('No such chat.', 404); };
  const draftOf = async (id) => { if (!drafts.has(id)) await state('state'); return drafts.get(id) ?? refuse('No such draft.', 404); };

  async function invitation(path, input) {
    const [token, key] = path.split('#');
    if (!isKey(key)) refuse('The link is not whole: the part after the # is missing. Ask for it again, and open all of it.');
    const row = await raw(token);
    const chat = await open(key, ['chat name', row.chatId], row.chat).then(oneLine, () => refuse('The link is not whole. Ask for it again, and open all of it.'));
    if (row.me) await whoAmI(row.me);
    if (row.member) { if (input) refuse('You are already in this chat. Send the link to the person it is for.'); return { chat, chatId: row.chatId, member: true }; }
    const names = await namesIn(row.chatId, key, row.people);
    if (!input) return { from: names.get(row.from) ?? 'Somebody', chat, you: me.name || null, askPrompt: row.askPrompt };
    const name = me.name || oneLine(input.name);
    if (!name) refuse('Type your name first.');
    const id = me.id || newId();
    // Taken by somebody in the chat, or by somebody who has left and whose messages still carry the name.
    if ([...names].some(([other, n]) => other !== id && n.toLowerCase() === name.toLowerCase())) refuse('Somebody in this chat already has that name. Type a different one.');
    const mine = me.name ? own : newKey();
    const out = await raw(token, { id, ...(!me.name && { me: await seal(mine, ['me', id], name) }), key: await seal(mine, ['chat key', row.chatId], key), name: await seal(key, ['name', row.chatId, id], name) });
    if (mine !== own) adopt(mine);
    return { ...out, ownLink: out.ownLink && `${out.ownLink}#${own}` };
  }

  async function join(path, input) {
    const row = await raw(path);
    if (!input) { if (row.me) await whoAmI(row.me); return { name: row.name, signedIn: row.me ? me.name : null }; }
    const id = newId(), mine = newKey();
    const { ownLink } = await raw(path, { id, me: await seal(mine, ['me', id], row.name) });
    adopt(mine);
    return { ownLink: `${ownLink}#${own}` };
  }

  // One that is not listed here carries nothing to lock.
  const locks = {
    async me({ name }) {
      if (!oneLine(name)) refuse('Type your name.');
      if (!me.id) await state('state');
      const mine = own ?? newKey();
      await raw('me', { name: await seal(mine, ['me', me.id], oneLine(name)) });
      if (mine !== own) adopt(mine);
      return {};
    },
    // For somebody whose key is lost. The old chats cannot be opened by anybody without it, so the person leaves them.
    async afresh({ name }) {
      if (!oneLine(name)) refuse('Type your name.');
      const mine = newKey();
      await raw('afresh', { name: await seal(mine, ['me', me.id], oneLine(name)) });
      keys.clear();
      adopt(mine);
      return {};
    },
    async chats({ name, askPrompt, people }) {
      if (!oneLine(name)) refuse('Give the chat a name.');
      if (!me.name) await state('state');
      if (!me.name) refuse('Type your name first.');
      const id = newId(), key = newKey();
      const out = await raw('chats', { id, name: await seal(key, ['chat name', id], oneLine(name)), key: await seal(own, ['chat key', id], key), mine: await seal(key, ['name', id, me.id], me.name), askPrompt: !!askPrompt, people });
      keys.set(id, key);
      chats.set(id, { askPrompt: !!askPrompt });
      return { chatId: id, ...(out.path && { path: `${out.path}#${key}`, expires: out.expires }) };
    },
    async messages(chatId, { text }) {
      const problem = badText(text), m = { id: newId() };
      if (problem) refuse(problem);
      const key = await chatKey(chatId);
      return raw(`chats/${chatId}/messages`, { id: m.id, sealed: await seal(key, about(chatId, { ...m, sender: me.id }), { text }) });
    },
    async drafts(chatId, { turns, asked, text, told }) {
      const said = parts(turns ?? [{ asked, answer: text }], told), id = newId();
      await chatKey(chatId);
      await raw(`chats/${chatId}/drafts`, { id, sealed: await seal(own, ['draft', chatId, id], said) });
      drafts.set(id, { chatId, byAI: true, ...said });
      return { id, asks: chats.get(chatId)?.askPrompt && !said.turns };
    },
    async asked(id, { asked }) {
      const d = await draftOf(id), turns = d.turns ? structuredClone(d.turns) : [{ asked: '', answer: d.text }];
      turns[0].asked = asked;
      const said = parts(turns);
      await raw(`messages/${id}/asked`, { sealed: await seal(own, ['draft', d.chatId, id], said) });
      drafts.set(id, { ...d, ...said });
      return {};
    },
    async send(id) {
      const { chatId, byAI, ...said } = await draftOf(id);
      if (byAI && chats.get(chatId).askPrompt && !(said.turns && said.turns.every((t) => t.asked))) refuse('This chat asks for what you asked your AI. Add it, then send.');
      await raw(`messages/${id}/send`, { sealed: await seal(await chatKey(chatId), about(chatId, { id, sender: me.id, byAI }), said) });
      drafts.delete(id);
      return {};
    },
    async asking(chatId, { on }) {
      const m = { id: newId(), notice: true }, key = await chatKey(chatId);
      const text = on ? `${me.name} now asks for the prompt with every AI answer.` : `${me.name} no longer asks for the prompt with AI answers.`;
      return raw(`chats/${chatId}/asking`, { on: !!on, id: m.id, sealed: await seal(key, about(chatId, { ...m, sender: me.id }), { text }) });
    },
    async invite(chatId, input) { const key = await chatKey(chatId), out = await raw(`chats/${chatId}/invite`, input); return { ...out, path: `${out.path}#${key}` }; },
    async link() { return { path: `${(await raw('link', {})).path}#${own}` }; },
    async connector() { return { path: `${(await raw('connector', {})).path}#${own}` }; },
    // The panel's code goes with a key made for it alone, under which this person's own key waits on the server until the code is used.
    async 'panel-code'() { const once = newKey(); return { code: `${(await raw('panel-code', { sealed: await seal(once, ['pair'], own) })).code}.${once}` }; },
    async 'let-in'(id) { return raw(`requests/${id}/let-in`, { from: me.name }); },
  };

  return async (path, data) => {
    if (path.startsWith('invite/')) return invitation(path, data);
    if (path.startsWith('join/')) return join(path, data);
    if (!data) return path.startsWith('state') ? state(path) : raw(path);
    const [what, id, verb] = path.split('/');
    const lock = Object.hasOwn(locks, verb ?? what) && locks[verb ?? what];
    return !lock ? raw(path, data) : verb ? lock(id, data) : lock(data);
  };
}

// A code from the page, with the key made for it: the server's answer to the one is opened with the other.
export async function pairWith(raw, typed) {
  const [code, once] = typed.split('.');
  const { key, sealed } = await raw('panel-pair', { code });
  return { key, own: await open(once, ['pair'], sealed) };
}
