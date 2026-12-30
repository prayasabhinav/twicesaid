// What a person's own device does, so that the server holds only what it cannot read and cannot write in anybody's name.
// The chat page, the Claude Code panel and connector.mjs all use this one file. Without it nobody could write or read a message.
// The cipher is AES-256-GCM. The signatures are Ed25519 (RFC 8032). Neither is written here: both come from the browser, from Node, or from a library.
//
// Four things made of 32 random bytes or worked out from them:
//   a person's own key   locks their name, their seed, their drafts, and their copy of each chat's key. It travels after the # of their own link.
//   a chat's key         locks the chat's name, the names in it and its messages. It travels after the # of an invitation.
//   a person's seed      signs what they send. It is kept locked with their own key, and nobody else ever holds it.
//   a person's id        is worked out from the seed. Anybody can check a signature with it, and nobody can sign with it. The server knows it.
// A browser does not send what follows a # to the server, so the server never gets the first three in a form it can use.
//
// SCHEMATIC
//
//   plain words from the page, the panel or a person's AI            what the server sends back
//         |                                                                |
//         v                                                                v
//   locksFor() gives back one function, call(), that takes a path and data, and sends each to its part:
//         |
//         |-- invite/...  invitation()  look at an invitation, or join with it
//         |-- join/...    join()        come in by a one-use link
//         |-- state...    state()       read everything, and ask again in full if this device lacks() what an answer leaves out
//         |                 |-- whoAmI()     open my own record: name and seed
//         |                 '-- readChat()   open one chat: namesIn(), then every message
//         |-- something to write: me() afresh() chats() messages() drafts() asked() send() asking()
//         |-- something to fetch: invite() link() connector(), and the panel's code
//         '-- anything else goes to the server as it is
//   call() also carries three things for the windows in which a person sees through the page:
//         held          every locked thing just as the server gave it: my record, and each chat's name, names and messages, filed by heldOf()
//         tries()       hands one message to tryLock(), below, with the key that belongs to it
//         wouldLeave()  locks some words as if to send them, and sends nothing
//
//   writing:   parts() or badText() checks the words -> put() -> sealSigned() -> toSign(), signature -> seal() -> bound(), cipher -> server
//   reading:   server -> open() -> cipher -> openSigned() -> toSign(), signature checked -> shape() -> page
//
//   seeing through, for the page, the start page and the panel:
//     tryLock()       tries a message's lock in five ways and checks its signature, on this device; place() is where it belongs, works() says how each went
//     turn()          turns one layer on or off, and turns the oldest off when too many are on
//     beneath()       what is under each part of a message, in words; pieces() cuts a locked thing in three, went() says how a try went
//     beneathName()   the same for a name
//
//   small parts used above
//     encode() decode()                     bytes to text and back
//     random() newId() newKey() isKey()     new ids and keys, and the look of a key
//     importKey() signingKey()              hand a key to the browser or Node
//     encrypt() decrypt()                   the cipher
//     publicOf() sign() verify()            the signatures
//     useCipher()                           other makers of the five above, for the Claude Code panel
//     newSelf() become()                    make a person, and go on as that person
//     codeOf()                              the short code two people compare
//     about() adopt() chatKey() draftOf()   what a message is bound to, and what this device holds
//     oneLine() refuse()                    a tidy name, and stopping with a reason
//   pairWith()   the panel's side of a code from the page

const MAX_TEXT = 7000, MAX_TURNS = 10, MAX_WHOLE = 40000, BLOCK = 256;
// Given bytes, gives them back as text that can stand in a link. Keys and locked things travel as text.
const encode = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); };
// Given that text, gives back the bytes.
const decode = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
// Given a number, gives back that many random bytes as text, from the device's own source of randomness.
const random = (n) => encode(crypto.getRandomValues(new Uint8Array(n)));
// Gives back a new id for a chat or a message: 12 characters.
const newId = () => random(9);
// Gives back a new key: 32 random bytes, 43 characters.
export const newKey = () => random(32);
// Given some text, says whether it has the look of a key. A link whose end was cut off is found out this way.
export const isKey = (text) => /^[\w-]{43}$/.test(text ?? '');
// Given a reason, stops what is being done. The page shows the reason to the person.
const refuse = (words, status = 400) => { throw Object.assign(new Error(words), { status }); };

// ---------- the cipher and the signatures, from the browser or Node ----------

// Given a key's bytes and what it is for, gives back the key in the form the platform's cipher takes.
const importKey = (key, use) => crypto.subtle.importKey('raw', key, 'AES-GCM', false, [use]);
// Given a seed's bytes, gives back the platform's signing key. The 16 bytes in front only say "an Ed25519 key follows" (RFC 8410).
const signingKey = (seed) => crypto.subtle.importKey('pkcs8', Uint8Array.from([48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32, ...seed]), 'Ed25519', true, ['sign']);
let tools = {
  // Given a key, a number used once, what the thing is bound to, and bytes: gives back the bytes locked.
  encrypt: async (key, iv, additionalData, bytes) => new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, await importKey(key, 'encrypt'), bytes)),
  // The other way. It stops with an error if the key is wrong or if anything at all was changed.
  decrypt: async (key, iv, additionalData, bytes) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, await importKey(key, 'decrypt'), bytes)),
  // Given a seed, gives back the public half, from which signatures are checked.
  publicOf: async (seed) => decode((await crypto.subtle.exportKey('jwk', await signingKey(seed))).x),
  // Given a seed and bytes, gives back the signature: 64 bytes that only a holder of the seed can make.
  sign: async (seed, bytes) => new Uint8Array(await crypto.subtle.sign('Ed25519', await signingKey(seed), bytes)),
  // Given the public half, a signature and bytes, says whether that seed signed exactly those bytes.
  verify: async (publicHalf, signature, bytes) => crypto.subtle.verify('Ed25519', await crypto.subtle.importKey('raw', publicHalf, 'Ed25519', false, ['verify']), signature, bytes),
};
// Given another set of the five functions above, uses them from then on. Claude Code gives its mods neither the cipher nor the signatures, so the panel brings its own.
export const useCipher = (other) => { tools = other; };

// ---------- locking and signing one thing ----------

// Given what is locked and where it belongs, gives back bytes the lock is bound to. They are not secret, but nothing opens if it was put anywhere else.
const bound = (about) => new TextEncoder().encode(JSON.stringify(['twicesaid 1', ...about]));
// Given a key, where the thing belongs, and the thing: gives it back locked. Two locks of the same words never look the same.
export async function seal(key, about, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), plain = new TextEncoder().encode(JSON.stringify(value));
  const padded = new Uint8Array(Math.ceil(plain.length / BLOCK) * BLOCK).fill(32);   // spaces, so that the size tells the length only roughly
  padded.set(plain);
  const locked = await tools.encrypt(decode(key), iv, bound(about), padded);
  const whole = new Uint8Array(12 + locked.length);
  whole.set(iv);
  whole.set(locked, 12);
  return encode(whole);
}
// Given the same key and place, gives back what was locked, or stops with an error.
export async function open(key, about, sealed) {
  const whole = decode(sealed);
  return JSON.parse(new TextDecoder().decode(await tools.decrypt(decode(key), whole.slice(0, 12), bound(about), whole.slice(12))));
}
// Given where a thing belongs and its words, gives back the bytes that are signed. The place is signed too, so a signature cannot be moved to another message.
const toSign = (about, said) => new TextEncoder().encode(JSON.stringify(['twicesaid signed 1', ...about, said]));
// Given a chat's key, the writer's seed, the place and the thing: signs it, then locks the thing and its signature together.
export async function sealSigned(key, seed, about, value) {
  const said = JSON.stringify(value);
  return seal(key, about, { said, sign: encode(await tools.sign(decode(seed), toSign(about, said))) });
}
const FORGED = new Error('Not signed by the person it is said to be from.');
// Given a chat's key, the place, the id of whoever is said to have written it, and the locked thing: gives back what was written.
// It stops with FORGED if the thing opens but that person did not sign it. Anybody in a chat has its key, so opening alone does not show who wrote.
export async function openSigned(key, about, writer, sealed) {
  const { said, sign } = await open(key, about, sealed);
  let isTheirs = false;
  try { isTheirs = await tools.verify(decode(writer), decode(sign), toSign(about, said)); } catch {}   // a signature or an id that is not one at all
  if (!isTheirs) throw FORGED;
  return JSON.parse(said);
}

// Given a person's own key and a name, makes a new person: a seed, the id that belongs to it, and the locked record of both that the server keeps for them.
export async function newSelf(own, name) {
  const seed = newKey();
  const id = encode(await tools.publicOf(decode(seed)).catch(() => refuse('This browser is too old for Twicesaid, because it cannot sign messages. Update it, or use another one.')));
  return { id, name, seed, record: await seal(own, ['me', id], { name, seed }) };
}
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Given a person's id, gives back their short code: 16 letters and digits in groups of four, from a SHA-256 of the id.
// Two people who compare it, in person or on a call, know that no other id was put in its place.
export async function codeOf(id) {
  const words = new TextEncoder().encode(JSON.stringify(['twicesaid code 1', id]));
  const bits = [...new Uint8Array(await crypto.subtle.digest('SHA-256', words))].map((b) => b.toString(2).padStart(8, '0')).join('');
  return bits.slice(0, 80).match(/.{5}/g).map((five) => LETTERS[parseInt(five, 2)]).join('').match(/.{4}/g).join('-');
}

// ---------- the words themselves ----------

// Given anything, gives back at most 40 characters on one line, without the marks that could upset a page. For names.
export const oneLine = (s) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029"<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
// Given a message's text, gives back what is wrong with it, or nothing.
const badText = (text) => typeof text !== 'string' || !text.trim() ? 'The message is empty.' : text.length > MAX_TEXT ? `A message holds at most ${MAX_TEXT} characters.` : null;

// Given pairs of {asked, answer}, gives back what an AI's draft holds. The answers are also the message's text.
function parts(turns, told = false) {
  if (!Array.isArray(turns) || !turns.length || turns.length > MAX_TURNS) refuse(`An answer holds from 1 to ${MAX_TURNS} turns.`);
  const clean = turns.map((t) => ({ asked: typeof t?.asked === 'string' ? t.asked.trim() : '', answer: t?.answer }));
  const problem = clean.map((t) => badText(t.answer) || (t.asked && badText(t.asked))).find(Boolean)
    || (JSON.stringify(clean).length > MAX_WHOLE ? `Together they are too long. The limit is ${MAX_WHOLE} characters.` : null);
  if (problem) refuse(problem);
  const asked = clean.some((t) => t.asked);
  return { text: clean.map((t) => t.answer).join('\n\n'), turns: asked ? clean : null, told: asked && told };
}
// Given what was opened, takes the shape that is expected and nothing else. What another person's device locked is still only their word.
const shape = (v) => ({ text: String(v?.text ?? ''), told: !!v?.told,
  turns: Array.isArray(v?.turns) ? v.turns.map((t) => ({ asked: String(t?.asked ?? ''), answer: String(t?.answer ?? '') })) : null });
const CLOSED = { text: 'This message could not be opened on this device.' };
const UNSIGNED = { text: 'This message is not shown, because the person it is said to be from did not sign it.' };

// Given a chat and a message, gives back what the message is bound to: its chat, itself, its writer, whether an AI wrote it, and whether it is a notice.
export const about = (chatId, m) => ['message', chatId, m.id, m.sender, m.byAI ? 1 : 0, m.notice ? 1 : 0];

// ---------- everything a page asks for ----------

// raw(path, data) asks the server and returns its JSON. The function that comes back is called the same way, with plain words in and out.
// own: this person's own key, or null. keep(key) is told of one made here, to be stored on this device.
export function locksFor(raw, own = null, keep = () => {}) {
  let me = { id: '', name: '', seed: '' };
  const keys = new Map(), titles = new Map(), called = new Map(), chats = new Map(), drafts = new Map(), listed = new Map();
  const held = { me: '', chats: new Map() };   // the locked things as they came, for the view that shows what the server has
  // Given a chat's id, gives back the place where its locked things are kept.
  const heldOf = (id) => { if (!held.chats.has(id)) held.chats.set(id, { name: '', names: new Map(), messages: new Map() }); return held.chats.get(id); };
  // Given a new own key, uses it from now on and has it stored on this device.
  const adopt = (key) => { own = key; keep(key); };
  // Given a person made here and their own key, goes on as that person, once the server has taken them.
  const become = (self, key) => { me = self; if (key !== own) adopt(key); };
  // Given a chat's key, a place and a thing, gives it back signed by me and locked.
  const put = (key, place, value) => sealSigned(key, me.seed, place, value);

  // Given my row on the server, opens my name and my seed with my own key. The record was locked for one id, so it does not open if the server gives another.
  async function whoAmI(row) {
    me = { id: row.id, name: '', seed: '' };
    if (!row.name) return;
    held.me = row.name;
    try {
      const { name, seed } = await open(own, ['me', row.id], row.name);
      me = { id: row.id, name: oneLine(name), seed };
    } catch { refuse('This device does not hold the key to your chats.', 'locked'); }
  }
  // Given a chat, its key and its people, gives back what each is called. A name its owner did not sign is not believed.
  async function namesIn(chatId, key, people) {
    const names = new Map(), used = new Map(), known = called.get(chatId) ?? new Map();
    called.set(chatId, known);
    for (const p of people) {
      if (p.name) heldOf(chatId).names.set(p.id, p.name);
      if (p.name) known.set(p.id, await openSigned(key, ['name', chatId, p.id], p.id, p.name).then(oneLine, () => 'Somebody'));
      const name = known.get(p.id);
      const n = (used.get(name.toLowerCase()) ?? 0) + 1;   // the server cannot see that two names are the same, so they are told apart here
      used.set(name.toLowerCase(), n);
      names.set(p.id, n > 1 ? `${name} (${n})` : name);
    }
    return names;
  }
  // Given one chat as the server holds it, gives it back opened: its name, the people with their codes, and the messages.
  async function readChat({ key, name, ...c }) {
    const { people } = listed.get(c.id);
    if (!keys.has(c.id)) keys.set(c.id, await open(own, ['chat key', c.id], key));
    const k = keys.get(c.id), names = await namesIn(c.id, k, people);
    if (name) heldOf(c.id).name = name;
    if (name) titles.set(c.id, oneLine(await open(k, ['chat name', c.id], name)));
    chats.set(c.id, { askPrompt: c.askPrompt });
    const messages = await Promise.all(c.messages.map(async ({ sealed, sender, missed, ...m }) => {
      heldOf(c.id).messages.set(m.id, sealed);
      const said = shape(await (m.draft ? open(own, ['draft', c.id, m.id], sealed) : openSigned(k, about(c.id, { ...m, sender }), sender, sealed)).catch((e) => (e === FORGED ? UNSIGNED : CLOSED)));
      if (m.draft) drafts.set(m.id, { chatId: c.id, byAI: m.byAI, ...said });
      return { ...m, ...said, sender, from: names.get(sender) ?? 'Somebody', mine: sender === me.id, missed: missed.map((id) => names.get(id) ?? 'Somebody') };
    }));
    const others = await Promise.all(people.filter((p) => p.here && p.id !== me.id).map(async (p) => ({ id: p.id, name: names.get(p.id), code: await codeOf(p.id) })));
    return { ...c, people: undefined, name: titles.get(c.id), others, members: others.map((p) => p.name), messages };
  }
  // Given the path to ask, gives back everything this person's page shows, opened.
  async function state(path) {
    const s = await raw(path);
    const n = Number(String(s.rev).split('.').at(-1)) || 0;   // answers can overtake each other, so an older list of people never replaces a newer one
    for (const c of s.chats) if (c.people && !(listed.get(c.id)?.n > n)) listed.set(c.id, { n, people: c.people });
    // An answer about what changed leaves out the names, keys and people sent before. If they are not held here any more, ask for everything.
    const lacks = (c) => !(c.key || keys.has(c.id)) || !(c.name || titles.has(c.id)) || !listed.has(c.id) || listed.get(c.id).people.some((p) => !p.name && !called.get(c.id)?.has(p.id));
    if (path !== 'state' && s.chats.some(lacks)) return state('state');
    await whoAmI(s.me);
    return { ...s, me: { ...s.me, name: me.name, code: me.name && await codeOf(me.id) }, chats: await Promise.all(s.chats.map(readChat)) };
  }
  // Given a chat's id, gives back its key, asking the server first if this device has not met the chat yet.
  const chatKey = async (id) => { if (!keys.has(id)) await state('state'); return keys.get(id) ?? refuse('No such chat.', 404); };
  // Given a draft's id, gives back the draft, in the same way.
  const draftOf = async (id) => { if (!drafts.has(id)) await state('state'); return drafts.get(id) ?? refuse('No such draft.', 404); };

  // Given an invitation, shows who sent it and to what. Given a name as well, joins: a new person is made here, unless somebody is signed in already.
  async function invitation(path, input) {
    const [token, key] = path.split('#');
    if (!isKey(key)) refuse('The link is not whole: the part after the # is missing. Ask for it again, and open all of it.');
    const row = await raw(token);
    const chat = await open(key, ['chat name', row.chatId], row.chat).then(oneLine, () => refuse('The link is not whole. Ask for it again, and open all of it.'));
    if (row.me) await whoAmI(row.me);
    if (row.member) { if (input) refuse('You are already in this chat. Send the link to the person it is for.'); return { chat, chatId: row.chatId, member: true }; }
    const names = await namesIn(row.chatId, key, row.people);
    heldOf(row.chatId).name = row.chat;
    if (!input) return { from: names.get(row.from) ?? 'Somebody', fromId: row.from, chat, chatId: row.chatId, you: me.name || null, askPrompt: row.askPrompt };
    const isNew = !me.name, name = me.name || oneLine(input.name);
    if (!name) refuse('Type your name first.');
    // Taken by somebody in the chat, or by somebody who has left and whose messages still carry the name. Whoever has a name already keeps it, and is told apart by a number.
    if (isNew && [...names.values()].some((n) => n.toLowerCase() === name.toLowerCase())) refuse('Somebody in this chat already has that name. Type a different one.');
    const mine = isNew ? newKey() : own, self = isNew ? await newSelf(mine, name) : me;
    const out = await raw(token, { ...(isNew && { id: self.id, me: self.record }), key: await seal(mine, ['chat key', row.chatId], key), name: await sealSigned(key, self.seed, ['name', row.chatId, self.id], name) });
    become(self, mine);
    return { ...out, ownLink: out.ownLink && `${out.ownLink}#${own}` };
  }

  // For somebody who asked to join and was let in. With no input it only looks: it gives back the name in their request, and the name of anybody signed in here.
  // With input, even an empty one, it makes a new person with the name in the request, uses the link up, and gives back that person's own link.
  async function join(path, input) {
    const row = await raw(path);
    if (!input) { if (row.me) await whoAmI(row.me); return { name: row.name, signedIn: row.me ? me.name : null }; }
    const mine = newKey(), self = await newSelf(mine, oneLine(row.name));
    const { ownLink } = await raw(path, { id: self.id, me: self.record });
    become(self, mine);
    return { ownLink: `${ownLink}#${own}` };
  }

  // Each of these is a request that needs something only this device has: a key to lock words with, a key to put after a link, or the person's name.
  // A path that is not listed here goes to the server as it is.
  const locks = {
    // Given a name, gives it to the first person on a server, who starts without one. Their id is made here too.
    async me({ name }) {
      if (!oneLine(name)) refuse('Type your name.');
      const mine = own ?? newKey(), self = await newSelf(mine, oneLine(name));
      await raw('me', { id: self.id, name: self.record });
      become(self, mine);
      return {};
    },
    // For somebody whose key is lost. Nobody can open the old chats without it, so the person leaves them and goes on as somebody new.
    async afresh({ name }) {
      if (!oneLine(name)) refuse('Type your name.');
      const mine = newKey(), self = await newSelf(mine, oneLine(name));
      await raw('afresh', { id: self.id, name: self.record });
      keys.clear();
      become(self, mine);
      return {};
    },
    // Given a name for it, starts a chat with a key of its own. With a number of people, gives back a link for a group too.
    async chats({ name, askPrompt, people }) {
      if (!oneLine(name)) refuse('Give the chat a name.');
      if (!me.name) await state('state');
      if (!me.name) refuse('Type your name first.');
      const id = newId(), key = newKey();
      const out = await raw('chats', { id, name: await seal(key, ['chat name', id], oneLine(name)), key: await seal(own, ['chat key', id], key), mine: await put(key, ['name', id, me.id], me.name), askPrompt: !!askPrompt, people });
      keys.set(id, key);
      chats.set(id, { askPrompt: !!askPrompt });
      return { chatId: id, ...(out.path && { path: `${out.path}#${key}`, expires: out.expires }) };
    },
    // Given a chat and a text, sends the text as a message from the person themselves.
    async messages(chatId, { text }) {
      const problem = badText(text), id = newId();
      if (problem) refuse(problem);
      const key = await chatKey(chatId);
      return raw(`chats/${chatId}/messages`, { id, sealed: await put(key, about(chatId, { id, sender: me.id }), { text }) });
    },
    // Given an AI's answer, keeps it as a draft that only its owner can open. It is not signed, because nothing has been sent.
    async drafts(chatId, { turns, asked, text, told }) {
      const said = parts(turns ?? [{ asked, answer: text }], told), id = newId();
      await chatKey(chatId);
      await raw(`chats/${chatId}/drafts`, { id, sealed: await seal(own, ['draft', chatId, id], said) });
      drafts.set(id, { chatId, byAI: true, ...said });
      return { id, asks: chats.get(chatId)?.askPrompt && !said.turns };
    },
    // Given a draft and what the person asked their AI, adds the question to the draft or changes it.
    async asked(id, { asked }) {
      const d = await draftOf(id), turns = d.turns ? structuredClone(d.turns) : [{ asked: '', answer: d.text }];
      turns[0].asked = asked;
      const said = parts(turns);
      await raw(`messages/${id}/asked`, { sealed: await seal(own, ['draft', d.chatId, id], said) });
      drafts.set(id, { ...d, ...said });
      return {};
    },
    // Given a draft, signs it, locks it again with the chat's key, and sends it. Refuses an AI's draft that has no question with it, in a chat that asks for the question.
    async send(id) {
      const { chatId, byAI, ...said } = await draftOf(id);
      if (byAI && chats.get(chatId).askPrompt && !(said.turns && said.turns.every((t) => t.asked))) refuse('This chat asks for what you asked your AI. Add it, then send.');
      await raw(`messages/${id}/send`, { sealed: await put(await chatKey(chatId), about(chatId, { id, sender: me.id, byAI }), said) });
      drafts.delete(id);
      return {};
    },
    // Given a chat and yes or no, turns on or off that everybody sends the prompt with an AI's answer, and says so in the chat.
    async asking(chatId, { on }) {
      const id = newId(), key = await chatKey(chatId);
      const text = on ? `${me.name} now asks for the prompt with every AI answer.` : `${me.name} no longer asks for the prompt with AI answers.`;
      return raw(`chats/${chatId}/asking`, { on: !!on, id, sealed: await put(key, about(chatId, { id, notice: true, sender: me.id }), { text }) });
    },
    // Given a chat, gives back a link that lets somebody in, with the chat's key after its #.
    async invite(chatId, input) { const key = await chatKey(chatId), out = await raw(`chats/${chatId}/invite`, input); return { ...out, path: `${out.path}#${key}` }; },
    // Gives back a new link that signs this person in, with their own key after its #.
    async link() { return { path: `${(await raw('link', {})).path}#${own}` }; },
    // Gives back the address for this person's own AI, in the same way.
    async connector() { return { path: `${(await raw('connector', {})).path}#${own}` }; },
    // Gives back a code for the panel, and a key made for that code alone. Under it this person's own key waits on the server until the code is used.
    async 'panel-code'() { const once = newKey(); return { code: `${(await raw('panel-code', { sealed: await seal(once, ['pair'], own) })).code}.${once}` }; },
    // Lets in somebody who asked to join. The name goes along so that the mail to them can be signed with it.
    async 'let-in'(id) { return raw(`requests/${id}/let-in`, { from: me.name }); },
  };

  // Given a chat and one of its messages as the page has it, tries the lock on what the server holds of it, with the key that belongs to it.
  const tries = (chatId, m) => tryLock(m.draft ? own : keys.get(chatId), chatId, m, heldOf(chatId).messages.get(m.id));
  // Given a chat and some words, gives back what would leave this device if they were sent. Nothing is sent.
  const wouldLeave = (chatId, text) => put(keys.get(chatId), about(chatId, { id: newId(), sender: me.id }), { text });

  // Given a path and data, hands them to the part above that knows what to lock or open.
  const call = async (path, data) => {
    if (path.startsWith('invite/')) return invitation(path, data);
    if (path.startsWith('join/')) return join(path, data);
    if (!data) return path.startsWith('state') ? state(path) : raw(path);
    const [what, id, verb] = path.split('/');
    const lock = Object.hasOwn(locks, verb ?? what) && locks[verb ?? what];
    return !lock ? raw(path, data) : verb ? lock(id, data) : lock(data);
  };
  return Object.assign(call, { held, tries, wouldLeave });
}

// ---------- seeing through ----------

// Given a key, a chat, a message as the page has it, and the locked thing it came as, tries the lock, and says of each try whether it opened:
// with the right key, with a key made this moment, with one letter changed, as if it belonged to another message, and with the mark of an AI put on or taken off.
// It also says whether the writer's signature is right, and gives back what is inside the lock. A draft is not signed, and its lock does not cover the mark.
export async function tryLock(key, chatId, m, sealed) {
  const middle = sealed.length >> 1;
  const changed = sealed.slice(0, middle) + (sealed[middle] === 'A' ? 'B' : 'A') + sealed.slice(middle + 1);
  // Given a message, gives back the place its lock is bound to.
  const place = (one) => (m.draft ? ['draft', chatId, one.id] : about(chatId, one));
  // Given work that stops with an error when it fails, says whether it was done.
  const works = (work) => work.then(() => true, () => false);
  const inside = await open(key, place(m), sealed).catch(() => null);
  return { rightKey: await works(open(key, place(m), sealed)), otherKey: await works(open(newKey(), place(m), sealed)), changed: await works(open(key, place(m), changed)),
    moved: await works(open(key, place({ ...m, id: newId() }), sealed)), marked: m.draft ? null : await works(open(key, place({ ...m, byAI: !m.byAI }), sealed)),
    inside: JSON.stringify(inside), signature: inside?.sign ?? '', signed: !m.draft && await works(openSigned(key, place(m), m.sender, sealed)) };
}
export const AT_ONCE = 3;   // how many layers can be on at once
// Given what is seen through now, and a thing and one layer of it, gives back what is seen through next. What was on goes off. What was off goes on, with the time.
// Only so many are on at once: when there are more, the one that was opened first goes off.
export function turn(open, id, layer, at) {
  const rest = open.filter((o) => o.id !== id || o.layer !== layer);
  return rest.length < open.length ? rest : [...rest, { id, layer, at }].slice(-AT_ONCE);
}
// Given something locked, gives back its three pieces: the 12 bytes in front, the locked words, and the 16 bytes at the end.
function pieces(sealed) {
  const whole = decode(sealed);
  return [whole.slice(0, 12), whole.slice(12, -16), whole.slice(-16)].map(encode);
}
// Given a locked name and the id of whoever it belongs to, or nothing for a chat, gives back the layers under that name.
export const beneathName = (sealed, id, isChat = false) => [
  ['known', 'What the server knows', `It knows this ${isChat ? 'chat' : 'person'} as ${id}. It does not know the name.`],
  ['held', 'What the server has', sealed, true],
  ['signed', 'Who signed it', isChat ? 'Nobody. The name of a chat is locked and not signed, so anybody in the chat who also ran the server could change it.' : 'This person did, on their own device. A name that they did not sign is shown as Somebody.'],
];
// Given a message as the page has it, the locked thing it came as, and what tries() found, or nothing yet, gives back the layers under each part of it.
// Each layer is a short word for it, a name, what there is to say, and whether that is a long locked thing. The page and the panel both show these, so they say the same.
export function beneath(m, sealed, found) {
  const [once, locked, end] = pieces(sealed), wait = 'Trying it now.';
  // Given one way of trying the lock, whether it opened and whether it should have, says how it went.
  const went = (how, didOpen, should) => found ? `${how} ${didOpen ? 'It opened.' : 'It did not open.'}${didOpen === should ? '' : ' That is wrong: the lock has failed, and this message should not be trusted.'}` : wait;
  const signature = m.draft ? 'Nobody yet. A message is signed when it is sent.' : !found ? wait : found.signed ? `The signature is right. It was made with the key of the person known as ${m.sender}.` : `Do not trust this message. The signature was not made with the key of the person known as ${m.sender}.`;
  return {
    words: [
      ['known', 'What the server knows', `Not the words. It knows that ${m.sender} wrote them${m.draft ? ', and that they have not been sent' : ''}, and that locked they are ${sealed.length} characters long. It also sees the address of the device you read this on.`],
      ['held', 'What the server has', sealed, true],
      ['once', 'The number used once', `${once}\n12 bytes made by chance for this message alone, so that the same words never look the same twice.`],
      ['locked', 'The locked words', locked, true],
      ['end', 'The check at the end', `${end}\nIf one letter of the whole is changed, these 16 bytes no longer fit, and nothing opens.`],
      ['inside', 'What is inside the lock', found?.inside ?? wait, true],
      ['signed', 'Who signed it', signature],
      ...(m.draft ? [] : [['signature', 'The signature', found?.signature ?? wait, true]]),
      ['right', 'Try the right key', went('With the right key.', found?.rightKey, true)],
      ['other', 'Try another key', went('With a key made this moment.', found?.otherKey, false)],
      ['changed', 'Change one letter', went('With the right key and one letter changed.', found?.changed, false)],
      ['moved', 'Put it in another place', went('With the right key, as if it were a different message.', found?.moved, false)],
    ],
    time: [
      ['word', 'Who says so', 'The server does. The time is not locked and not signed, so you have only its word for it. It could also hold a message back, and nothing here would show that.'],
      ['exact', 'To the second', new Date(m.at).toISOString().replace('T', ' ').replace('Z', ' UTC')],
    ],
    mark: [
      ['word', 'Who says so', m.draft ? 'Your AI left this through its own key, which can only leave drafts.' : 'The writer does. The mark is in what they signed. Nobody can check that an AI wrote the words.'],
      ...(m.draft ? [] : [['marked', 'Take the mark off', went('With the right key and without the mark.', found?.marked, false)]]),
    ],
    missed: [['word', 'Who says so', 'The server does. It keeps who had stopped messages when this was sent, and that is not locked.']],
  };
}

// Given a code from the page with the key made for it, gives back the panel's sign-in key and the person's own key. The server's answer to the one is opened with the other.
export async function pairWith(raw, typed) {
  const [code, once] = typed.split('.');
  const { key, sealed } = await raw('panel-pair', { code });
  return { key, own: await open(once, ['pair'], sealed) };
}
