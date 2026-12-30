// Twicesaid: a chat page for people, each with their own AI. This is the server: one process, one SQLite file. Without it nobody's message reaches anybody.
// Two rules it exists to keep. It holds names, messages and drafts only as they were locked on somebody's own device (client.mjs), and has no key to them.
// And an AI's key can read what its owner gave and leave drafts: only the owner's page or panel can give, send, invite, accept, stop or leave.
// It does not check signatures. It could not see them, and the readers' own devices do it.
//
// SCHEMATIC
//
//   started from the command line:  openDb() -> serve(), and a first link for the first person from firstPerson()
//
//   a browser, a panel or an AI's connector asks for something
//         |
//         v
//   serve(), at each request
//         |-- a page, a picture or a font -> html() with csp(), example() and secure(); /k/... signs in with signIn()
//         '-- /api/... -> api()
//               |
//               |-- body()     what was sent, at most so long
//               |-- whoIs()    whose key came with it -> personByKey() -> hash()
//               |-- an AI's key: refused, unless what it asks for is on the short list
//               |-- without a key: ask for an invitation, come in by a link, look at an invitation, or exchange a panel's code with takeCode()
//               '-- with a key:
//                     read      state(): chatsOf(), peopleOf(), groupLink(), or the live line that says "changed"
//                     myself    renew(), when a device has made its person's id
//                     write     write() -> deliver() -> tellChat() -> tell()
//                     chats     enter() leave() newInvite() groupSize() member()
//                     requests  forget() firstId()
//               every answer leaves through send(), and a refusal is raised by refuse()
//
//   small parts:  random() a new key    isId() newPersonId() the look of an id    newPerson()
//                 sealed() the look of something locked    oneLine() plain() a tidy line    add()
//                 q() get() all() run() ask the database    wipe() erase() deleting for good
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { isAddress, mailFromSettings } from './mail.mjs';
import { forAI, framed, merge } from './words.mjs';

const CODE_MINUTES = 5, MAX_GROUP = 100, GROUP_DAYS = 7;
// The most that may be stored as one message, name or key. The page and the panel keep closer limits, on what is inside.
const MAX_SEALED = 300000;
// Asking for an invitation: how many may wait, for how long, and how many may arrive in a minute from everybody together.
const MAX_REQUESTS = 50, REQUEST_DAYS = 30, LINK_DAYS = 7, REQUESTS_A_MINUTE = 10, MAX_CONTACT = 120, MAX_LINE = 300;
// Gives back new random text, for keys and links.
const random = (bytes = 24) => randomBytes(bytes).toString('base64url');
// Given a sign-in key, the secret part of an invitation, or a panel's code, gives back its fingerprint. Only the fingerprint is stored, so these cannot be read out of the file.
const hash = (key) => createHash('sha256').update(key).digest('hex');
// Given anything, gives back at most 40 characters on one line. For the two names that come unlocked: of somebody asking to join, and of the first person, who signs the mail that lets them in.
const oneLine = (s) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029"<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

// Given a file's name, opens the database in it, or makes one. It refuses a file from an earlier Twicesaid rather than change it.
function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA secure_delete = ON');   // what is deleted is written over, not only marked as free
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version !== 11 && db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE name = 'person'").get())
    throw new Error(`${file} is from an earlier Twicesaid, whose messages were not signed. Name a new file in CHAT_DB.`);
  // name, key and sealed are locked on somebody's device. The server cannot open them. A person's id is what their signatures are checked with.
  if (version !== 11) db.exec(`
    PRAGMA journal_mode = WAL;
    BEGIN;
    CREATE TABLE person (id TEXT PRIMARY KEY, name TEXT NOT NULL, page_hash TEXT NOT NULL, asked_at INTEGER, panel_at INTEGER);
    -- Further keys: a link sent to oneself, the Claude Code panel, or the owner's AI, which may do much less.
    CREATE TABLE also_key (hash TEXT PRIMARY KEY, person_id TEXT NOT NULL, kind TEXT NOT NULL);
    CREATE TABLE panel_code (hash TEXT PRIMARY KEY, person_id TEXT NOT NULL, expires INTEGER NOT NULL, sealed TEXT NOT NULL);
    CREATE TABLE chat (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL, ask_prompt INTEGER NOT NULL);
    CREATE TABLE member (chat_id TEXT, person_id TEXT, key TEXT NOT NULL, stopped INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, person_id));
    -- What each person is called in a chat. It stays when they leave, since their messages do.
    CREATE TABLE called (chat_id TEXT, person_id TEXT, name TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, person_id));
    -- group_max and expires are empty for an invitation that lets one person in, once.
    CREATE TABLE invite (hash TEXT PRIMARY KEY, chat_id TEXT NOT NULL, from_id TEXT NOT NULL, group_max INTEGER, expires INTEGER, joined INTEGER NOT NULL DEFAULT 0);
    -- A draft is locked with its writer's own key, and a sent message with the chat's. notice: a line about the chat, not a message.
    CREATE TABLE message (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL, by_claude INTEGER NOT NULL, notice INTEGER NOT NULL, sealed TEXT NOT NULL,
      at INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0, missed TEXT NOT NULL DEFAULT '[]', rev INTEGER NOT NULL DEFAULT 0);
    -- A row here is the only way a message reaches a person other than its sender. It is made when the message is sent.
    CREATE TABLE delivery (message_id TEXT, person_id TEXT, given INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (message_id, person_id));
    -- A count that goes up with every change to what a page can show. The database keeps it itself, so no path through the code can forget to.
    CREATE TABLE seq (epoch TEXT NOT NULL, n INTEGER NOT NULL);   -- the epoch is this database's own, so a count from another is not believed
    INSERT INTO seq VALUES (lower(hex(randomblob(6))), 0);
    CREATE TABLE gone (id TEXT NOT NULL, person_id TEXT NOT NULL, rev INTEGER NOT NULL);   -- messages that are no longer there, for whoever wrote them
    ${[['message', 'INSERT'], ['delivery', 'INSERT'], ['member', 'INSERT'], ['called', 'INSERT'], ['called', 'UPDATE OF name'], ['message', 'UPDATE OF sent, at, sealed, missed'], ['delivery', 'UPDATE OF given, read']]
      .map(([t, when]) => `CREATE TRIGGER ${t}_${when.slice(0, 6)} AFTER ${when} ON ${t} BEGIN UPDATE seq SET n = n + 1; UPDATE ${t} SET rev = (SELECT n FROM seq) WHERE rowid = NEW.rowid; END;`).join(' ')}
    -- Somebody leaving changes the list of people too, so their name counts as changed, and the list is sent again.
    CREATE TRIGGER member_gone AFTER DELETE ON member BEGIN UPDATE called SET name = name WHERE chat_id = OLD.chat_id AND person_id = OLD.person_id; END;
    CREATE TRIGGER message_gone AFTER DELETE ON message BEGIN UPDATE seq SET n = n + 1; INSERT INTO gone VALUES (OLD.id, OLD.sender_id, (SELECT n FROM seq)); END;
    -- Somebody asking for an invitation, which the first person here reads. hash and expires are of the one-use link, once they have been let in.
    CREATE TABLE request (id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL, line TEXT NOT NULL, at INTEGER NOT NULL, hash TEXT, expires INTEGER);
    PRAGMA user_version = 11;
    COMMIT;
  `);
  // Given a question in the database's language, makes it ready to ask.
  const q = (sql) => db.prepare(sql);
  return {
    db,
    // Gives back the first row that answers.
    get: (sql, ...a) => q(sql).get(...a),
    // Gives back every row that answers.
    all: (sql, ...a) => q(sql).all(...a),
    // Changes something, and gives back how many rows changed.
    run: (sql, ...a) => q(sql).run(...a),
  };
}

// Given a sign-in key, gives back whose it is, and which: 'page' for the first one, or the kind it was made as.
const personByKey = (db, key) => db.get(`SELECT person.*, 'page' AS kind FROM person WHERE page_hash = ?1
  UNION ALL SELECT person.*, also_key.kind FROM also_key JOIN person ON person.id = person_id WHERE hash = ?1`, hash(key));

// Given an id and a locked record, stores somebody new, and gives back the key that signs them in.
function newPerson(db, id, name) {
  const key = random();
  db.run('INSERT INTO person (id, name, page_hash) VALUES (?, ?, ?)', id, name, hash(key));
  return { id, key };
}

// Stores the first person on a new server, before any device has made them a real id or a name, and gives back their sign-in key.
const firstPerson = (db) => newPerson(db, random(9), '').key;

// Given a reason and a number, stops the request with them. The page shows the reason.
const refuse = (words, status = 400) => { throw Object.assign(new Error(words), { status }); };
// Given an id for a chat or a message, says whether it has the look of one. Ids are made on the device, because what is locked is bound to its id.
const isId = (id) => typeof id === 'string' && /^[\w-]{12}$/.test(id);
// Given an id for a person, gives it back, or refuses. It is the public half of what they sign with: 32 bytes, 43 characters. Nobody can take one that is in use.
const newPersonId = (db, id) => (typeof id === 'string' && /^[\w-]{43}$/.test(id) && !db.get('SELECT 1 AS yes FROM person WHERE id = ?', id) ? id : refuse('Load the page again.'));
// Given something that should be locked, gives it back, or refuses.
// The server cannot tell what is inside, only that it has the look of something locked: no words of a language pass for it by accident.
function sealed(value) {
  if (typeof value !== 'string' || value.length > MAX_SEALED || !/^[\w-]{370,}$/.test(value)) refuse('That is not locked as Twicesaid locks things. Load the page again.');
  return value;
}

// mod is where the Claude Code panel is installed from: the public repository, unless a copy of it is kept elsewhere.
const PANEL = 'prayasabhinav/twicesaid';

// Given the database's file, a port and the settings, starts the server and gives it back. Everything below happens inside it.
export function serve({ file, port = 8811, host = '127.0.0.1', mod = process.env.CHAT_PANEL, requests = process.env.CHAT_REQUESTS === '1', mail = mailFromSettings }) {
  mod = /^[\w./:@-]{3,200}$/.test(mod ?? '') ? mod : PANEL;
  const db = openDb(file);
  const qr = readFileSync(new URL('./vendor/qrcode-generator-2.0.4.js', import.meta.url), 'utf8');
  // The worked example is written once, in the start page, and the chats show it to somebody who has none yet.
  const homeFile = readFileSync(new URL('./public/home.html', import.meta.url), 'utf8');
  // Given two marks in the start page, gives back what stands between them.
  const example = (from, to) => homeFile.split(from + '\n')[1].split(to)[0];
  const client = readFileSync(new URL('./client.mjs', import.meta.url), 'utf8').replaceAll(/^export /gm, '');
  const page = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8').replace('/*QR*/', () => qr).replace('/*CLIENT*/', () => client).replace('/*SHARED*/', () => [forAI, framed, merge].join('\n'))
    .replace('/*EXAMPLE*/', () => example('/*EXAMPLE*/', '/*END*/')).replace('<!--EXAMPLE-->', () => example('<!--EXAMPLE-->', '<!--END-->')).replace('//EXAMPLE', () => example('//EXAMPLE', '//END'));
  // The start page, for somebody who is not signed in. It draws the same scenes as the chats, taken from their page.
  const drawing = /<template id="picture">[\s\S]*?<\/template>/.exec(page)[0];
  const home = homeFile.replace('<!--PICTURE-->', () => drawing)
    .replace('/*PIC*/', () => page.split('\n').filter((line) => line.startsWith('.pic')).join('\n')).replaceAll('__PANEL__', () => mod);
  const share = readFileSync(new URL('./images/share.png', import.meta.url));
  // Given a page, gives back the rule a browser is to hold it to: run only this page's own script, and ask nothing of any other site.
  const csp = (html) => `default-src 'none'; script-src 'sha256-${createHash('sha256').update(html.match(/<script>([\s\S]*?)<\/script>/)[1]).digest('base64')}'; style-src 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'`;
  const pageCsp = csp(page), homeCsp = csp(home).replace('img-src', "img-src 'self'");   // the script is the same with the choice or without
  const start = requests ? home : home.replace(/ *<!--ask-->[\s\S]*?<!--\/ask-->\n/g, '');
  // Given a page and its rule, sends the page. A link's preview needs whole addresses, and each copy of this has its own, so they are taken from the request.
  const html = (req, res, text, policy) => {
    const host = /^[\w.:[\]-]+$/.test(req.headers.host) ? req.headers.host : '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': policy }).end(text.replaceAll('__ORIGIN__', `${secure(req) ? 'https' : 'http'}://${host}`));
  };
  const fonts = Object.fromEntries(['gabarito', 'redhatmono'].map((n) => [`/fonts/${n}.woff2`, readFileSync(new URL(`./public/fonts/${n}.woff2`, import.meta.url))]));
  const steps = Object.fromEntries(readdirSync(new URL('./public/steps/', import.meta.url)).filter((n) => n.endsWith('.webp')).map((n) => [`/steps/${n}`, readFileSync(new URL(`./public/steps/${n}`, import.meta.url))]));
  const streams = new Map();   // person id -> open event streams
  const arrived = [];   // when the last requests came, for all visitors together: no visitor's address is kept
  // Gives back the id of the first person here, who answers those asking to join.
  const firstId = () => db.get('SELECT id FROM person ORDER BY rowid LIMIT 1')?.id;
  // Empties what waits. Recent changes wait in a file beside the database, so that is emptied too, and what was deleted is in neither.
  const wipe = () => db.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  // Deletes what is asked, and empties what waits if anything went.
  const erase = (sql, ...a) => { if (db.run(sql, ...a).changes) wipe(); };
  // Deletes old requests to join. Unanswered for too long, or let in and the link has run out: the request goes, and the contact with it.
  const forget = () => erase('DELETE FROM request WHERE (hash IS NULL AND at <= ?1) OR expires <= ?2', Date.now() - REQUEST_DAYS * 86400000, Date.now());
  forget();
  const forgetting = setInterval(forget, 3600000);

  // Given a person, tells their open pages that something changed. The pages then ask what.
  const tell = (personId) => { for (const res of streams.get(personId) ?? []) res.write('data: changed\n\n'); };
  // Given a chat, tells everybody in it.
  const tellChat = (chatId) => db.all('SELECT person_id FROM member WHERE chat_id = ?', chatId).forEach((m) => tell(m.person_id));
  // Puts an item in the set kept for an id.
  const add = (map, id, item) => { if (!map.has(id)) map.set(id, new Set()); map.get(id).add(item); };

  // Given a chat and a person, gives back their place in it, or nothing if they are not in it.
  const member = (chatId, personId) => db.get('SELECT * FROM member WHERE chat_id = ? AND person_id = ?', chatId, personId);
  // Given a person, gives back the chats they are in.
  const chatsOf = (personId) => db.all('SELECT chat.*, member.key, member.stopped, member.rev AS joined FROM chat JOIN member ON chat.id = member.chat_id WHERE member.person_id = ? ORDER BY chat.rowid', personId);

  // Given a chat, gives back everybody who is or was in it. Whoever holds an earlier answer has the list up to `held`. If nobody has come or gone since, gives back nothing.
  // Otherwise the whole list goes, and with it only the new names, because a locked name is long.
  const peopleOf = (chatId, held = -1) => db.get('SELECT max(rev) AS rev FROM called WHERE chat_id = ?', chatId).rev <= held ? undefined : db.all('SELECT person_id AS id, CASE WHEN rev > ?2 THEN name END AS name, EXISTS (SELECT 1 FROM member m WHERE m.chat_id = c.chat_id AND m.person_id = c.person_id) AS here FROM called c WHERE chat_id = ?1 ORDER BY rowid', chatId, held);

  // Given a chat, gives back how its group link stands, if there is one that still works.
  const groupLink = (chatId) => db.get('SELECT group_max AS max, expires, joined FROM invite WHERE chat_id = ? AND group_max IS NOT NULL AND expires > ?', chatId, Date.now());

  // Gives back what one person's page needs: who they are, their chats with the people in them, their own messages and drafts, and the messages delivered to them.
  // The first person's page may get the requests to join as well. An AI's key gets only those messages that its owner gave and it has not read.
  // `since` is what an earlier answer called rev. With it, only the messages and names that changed after that answer are sent.
  function state(me, since, seesRequests) {
    if (seesRequests) forget();
    const { epoch, n } = db.get('SELECT * FROM seq');
    const [from, person, at] = String(since ?? '').split('.');
    const held = from === epoch && person === me.id && Number(at) <= n ? Number(at) : -1;   // -1: believe nothing, send all
    return {
      rev: `${epoch}.${me.id}.${n}`, full: held < 0,
      gone: held < 0 ? [] : db.all('SELECT id FROM gone WHERE person_id = ? AND rev > ?', me.id, held).map((g) => g.id),
      mod,
      ...(seesRequests && { requests: db.all('SELECT id, name, contact, line, hash IS NOT NULL AS answered, expires FROM request ORDER BY at, rowid').map((r) => ({ ...r, byMail: !!mail && isAddress(r.contact) })) }),
      me: { id: me.id, name: me.name, hasConnector: !!db.get("SELECT 1 AS yes FROM also_key WHERE person_id = ? AND kind = 'ai'", me.id), askedAt: me.asked_at,
        panelAt: me.panel_at, hasPanelKey: !!db.get("SELECT 1 AS yes FROM also_key WHERE person_id = ? AND kind = 'panel'", me.id) },
      chats: chatsOf(me.id).map((chat) => ({
        id: chat.id, fresh: chat.joined > held,   // joined since this page last asked: its messages are sent whole
        ...(chat.joined > held && { name: chat.name, key: chat.key }), askPrompt: !!chat.ask_prompt, stopped: !!chat.stopped, owner: chat.owner_id === me.id,
        group: chat.owner_id === me.id ? groupLink(chat.id) ?? null : null,
        people: peopleOf(chat.id, chat.joined > held ? -1 : held),
        messages: db.all(`SELECT m.*, m.rowid AS n, d.given, d.read FROM message m
            LEFT JOIN delivery d ON d.message_id = m.id AND d.person_id = ?1
            WHERE m.chat_id = ?2 AND (m.sender_id = ?1 OR d.message_id IS NOT NULL) AND (?3 OR max(m.rev, ifnull(d.rev, 0)) > ?4)
              AND (NOT ?5 OR (d.given = 1 AND d.read = 0 AND NOT ?6))   -- an AI's key gets only what its owner gave, once
            ORDER BY m.at, m.rowid`, me.id, chat.id, chat.joined > held ? 1 : 0, held, me.kind === 'ai' ? 1 : 0, chat.stopped)
          .map((m) => ({ id: m.id, n: m.n, sender: m.sender_id, byAI: !!m.by_claude, sealed: m.sealed, at: m.at, draft: !m.sent, notice: !!m.notice,
            missed: m.sender_id === me.id ? JSON.parse(m.missed) : [], given: !!m.given, read: !!m.read })),
      })),
    };
  }

  // Sending is the one moment at which a message gets recipients. Whoever has stopped gets none, and the sender is told.
  function deliver(messageId, chatId, senderId) {
    const missed = [];
    for (const m of db.all('SELECT person_id, stopped FROM member WHERE chat_id = ? AND person_id != ?', chatId, senderId)) {
      if (m.stopped) missed.push(m.person_id);
      else db.run('INSERT INTO delivery (message_id, person_id) VALUES (?, ?)', messageId, m.person_id);
    }
    db.run('UPDATE message SET sent = 1, at = ?, missed = ? WHERE id = ?', Date.now(), JSON.stringify(missed), messageId);
    tellChat(chatId);
  }

  // Given a chat, a writer and something locked, stores it as a message not yet sent, and gives back its id.
  function write(chatId, senderId, input, { byAI = false, notice = false } = {}) {
    if (!isId(input.id) || db.get('SELECT 1 AS yes FROM message WHERE id = ?', input.id)) refuse('Load the page again, then send.');
    db.run('INSERT INTO message (id, chat_id, sender_id, by_claude, notice, sealed, at) VALUES (?, ?, ?, ?, ?, ?, ?)', input.id, chatId, senderId, byAI ? 1 : 0, notice ? 1 : 0, sealed(input.sealed), Date.now());
    return input.id;
  }

  // Makes an invitation and gives back its link: for one person where max is null, and otherwise for a group.
  function newInvite(me, chatId, max) {
    const token = random(), expires = max === null ? null : Date.now() + GROUP_DAYS * 86400000;
    db.run('INSERT INTO invite (hash, chat_id, from_id, group_max, expires) VALUES (?, ?, ?, ?, ?)', hash(token), chatId, me.id, max, expires);
    if (max !== null) tell(me.id);
    return { path: `/i/${token}`, ...(max !== null && { expires }) };
  }
  // Given how many a group link should let in, gives the number back, or refuses.
  const groupSize = (n) => (Number.isInteger(n) && n >= 2 && n <= MAX_GROUP ? n : refuse(`A group link lets in from 2 to ${MAX_GROUP} people.`));

  // Puts a person in a chat, with their locked copy of its key and their signed name.
  function enter(chatId, personId, input) {
    db.run('INSERT INTO member (chat_id, person_id, key) VALUES (?, ?, ?)', chatId, personId, sealed(input.key));
    db.run('INSERT INTO called (chat_id, person_id, name) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name', chatId, personId, sealed(input.name));
  }

  // Given a person, and the id and locked record their device has now made, puts these in the place of the old ones.
  // Used when somebody without a name gives one, or joins a chat with one, and each time somebody starts again because their key is lost.
  function renew(me, id, name) {
    newPersonId(db, id);
    db.run('UPDATE person SET id = ?, name = ? WHERE id = ?', id, sealed(name), me.id);
    for (const table of ['also_key', 'panel_code']) db.run(`UPDATE ${table} SET person_id = ? WHERE person_id = ?`, id, me.id);
    if (streams.has(me.id)) { streams.set(id, streams.get(me.id)); streams.delete(me.id); }   // their open pages go on hearing
    tell(id);
  }

  // Takes a person out of a chat. What they sent stays for the others, and their drafts, their invitations and what waited for them go.
  function leave(chatId, personId) {
    db.run('DELETE FROM delivery WHERE person_id = ? AND message_id IN (SELECT id FROM message WHERE chat_id = ?)', personId, chatId);
    db.run('DELETE FROM message WHERE chat_id = ? AND sender_id = ? AND sent = 0', chatId, personId);
    db.run('DELETE FROM invite WHERE chat_id = ? AND from_id = ?', chatId, personId);
    db.run('DELETE FROM member WHERE chat_id = ? AND person_id = ?', chatId, personId);
    tell(personId);
    tellChat(chatId);
  }

  // ---------- the page ----------

  // Says whether the visitor came by https.
  const secure = (req) => req.headers['x-forwarded-proto'] === 'https';
  // Has the browser keep a sign-in key, where no page's script can read it.
  const signIn = (req, res, key) => res.setHeader('Set-Cookie', `key=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure(req) ? '; Secure' : ''}`);
  // Gives back who is asking, by the key the browser sent, or nothing.
  const whoIs = (req) => {
    const key = /(?:^|;\s*)key=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
    return key ? personByKey(db, key) : null;
  };

  // Given a code typed in the panel, gives back what waits under it, and uses the code up. A code works once, for five minutes.
  function takeCode(typed) {
    db.run('DELETE FROM panel_code WHERE expires <= ?', Date.now());
    const wanted = hash(String(typed ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    const found = db.get('SELECT * FROM panel_code WHERE hash = ?', wanted);
    if (found) db.run('DELETE FROM panel_code WHERE hash = ?', wanted);
    return found;
  }

  // All that the key of a person's AI may do. An AI talked round by a message can let nobody in where people already are:
  // the only invitation it can get is to a chat made in the same request.
  const FOR_AI = { GET: /^\/api\/state$/, POST: /^\/api\/(chats|chats\/[\w-]+\/drafts|messages\/[\w-]+\/read)$/ };

  // Given a request, does what it asks for and answers it. Everything a page, a panel or a connector can do passes through here.
  async function api(req, res, path) {
    const me = whoIs(req);
    if (me?.kind === 'ai' && !FOR_AI[req.method]?.test(path)) return send(res, 403, { error: 'An AI may not do this. Its owner can, on the chat page.' });
    const [, , what, id, verb] = path.split('/');
    // A change must be a JSON POST, which another site cannot make a browser send here without asking first.
    if (req.method === 'POST' && !req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'JSON only.' });
    const input = req.method === 'POST' ? await body(req) : {};

    // Asking for an invitation. It needs no sign-in key.
    if (what === 'request' && !id && req.method === 'POST') {
      if (!requests) return send(res, 404, { error: 'Not found.' });
      forget();
      // Tidies what a visitor typed into one line.
      const plain = (value) => String(value ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim();
      const name = oneLine(input.name), contact = plain(input.contact), line = plain(input.line);
      if (!name || !contact || !line) return send(res, 400, { error: 'All three are needed: your name, where you can be reached, and a line about you.' });
      if (contact.length > MAX_CONTACT || line.length > MAX_LINE) return send(res, 400, { error: `The address or number holds at most ${MAX_CONTACT} characters, and the line ${MAX_LINE}.` });
      while (arrived[0] <= Date.now() - 60000) arrived.shift();
      if (arrived.length >= REQUESTS_A_MINUTE) return send(res, 429, { error: 'Many people are asking at once. Try again in a minute.' });
      if (db.get('SELECT count(*) AS n FROM request WHERE hash IS NULL').n >= MAX_REQUESTS) return send(res, 429, { error: 'No more requests can be taken just now. Try another day.' });
      arrived.push(Date.now());
      db.run('INSERT INTO request (id, name, contact, line, at) VALUES (?, ?, ?, ?, ?)', random(9), name, contact, line, Date.now());
      tell(firstId());
      // Nobody waits for the alert, and it carries nothing the visitor typed, because that is to be deleted from here.
      mail?.send(mail.notify, 'Somebody asks to join Twicesaid', `Somebody has asked for an invitation to Twicesaid. Their request is here:\n${mail.url}/chats#asking\n\nIt is deleted if it is not answered within ${REQUEST_DAYS} days.`);
      return send(res, 200, { contact });
    }

    // The one-use link. Looking at it spends nothing, so a mail program's preview cannot use it up.
    if (what === 'join') {
      if (!requests) return send(res, 404, { error: 'Not found.' });
      forget();
      const asked = db.get('SELECT * FROM request WHERE hash = ?', hash(id ?? ''));
      if (!asked) return send(res, 404, { error: 'This link has been used, has run out, or is not whole. Ask for a new one.' });
      if (req.method === 'GET') return send(res, 200, { name: asked.name, me: me && { id: me.id, name: me.name } });
      if (me) return send(res, 400, { error: 'This browser is signed in already. The link is for the person who asked.' });
      const person = newPerson(db, newPersonId(db, input.id), sealed(input.me));
      erase('DELETE FROM request WHERE id = ?', asked.id);
      signIn(req, res, person.key);
      tell(firstId());
      return send(res, 200, { ownLink: `/k/${person.key}` });
    }

    if (what === 'invite') {
      const invite = db.get('SELECT invite.*, chat.name AS chat, chat.ask_prompt FROM invite JOIN chat ON chat.id = chat_id WHERE hash = ?', hash(id ?? ''));
      if (!invite) return send(res, 404, { error: 'This invitation has been used or turned off, or the link is not whole. Ask for a new one.' });
      const inIt = !!me && !!member(invite.chat_id, me.id);
      const about = { chat: invite.chat, chatId: invite.chat_id, me: me && { id: me.id, name: me.name } };
      if (req.method === 'GET' && inIt) return send(res, 200, { ...about, member: true });
      if (invite.expires && invite.expires <= Date.now()) return send(res, 404, { error: 'This invitation has ended. Ask for a new one.' });
      if (invite.group_max && invite.joined >= invite.group_max) return send(res, 404, { error: 'This invitation is full. Ask for a new one.' });
      if (req.method === 'GET') return send(res, 200, { ...about, from: invite.from_id, askPrompt: !!invite.ask_prompt, people: peopleOf(invite.chat_id) });
      if (inIt) return send(res, 400, { error: 'You are already in this chat. Send the link to the person it is for.' });
      if (!me?.name) { sealed(input.me); newPersonId(db, input.id); }
      sealed(input.key); sealed(input.name);   // all looked at before anything is used up
      if (me && !me.name) renew(me, input.id, input.me);
      const personId = me?.name ? me.id : input.id, person = me ?? newPerson(db, personId, input.me);
      if (invite.group_max) db.run('UPDATE invite SET joined = joined + 1 WHERE hash = ?', invite.hash);
      else db.run('DELETE FROM invite WHERE hash = ?', invite.hash);
      if (!me) signIn(req, res, person.key);
      enter(invite.chat_id, personId, input);
      tellChat(invite.chat_id);
      return send(res, 200, { chatId: invite.chat_id, ownLink: me ? null : `/k/${person.key}` });
    }

    // The panel exchanges the short code its owner typed for a key of its own. The code came from a signed-in page.
    if (what === 'panel-pair' && req.method === 'POST') {
      const found = takeCode(input.code);
      if (!found) return send(res, 404, { error: 'That code does not work. Get a new one from your chat page.' });
      const key = random();
      db.run("INSERT INTO also_key (hash, person_id, kind) VALUES (?, ?, 'panel')", hash(key), found.person_id);
      tell(found.person_id);
      return send(res, 200, { key, sealed: found.sealed });
    }

    if (!me) return send(res, 401, { error: 'This browser is not signed in. Open your own link, or an invitation.' });
    // Requests are for the first person, at their own page: not for the panel, which an AI is beside.
    const seesRequests = requests && !req.headers['x-panel'] && me.id === firstId() && me.kind !== 'panel';
    if (req.method === 'GET') {
      if (what === 'state') {
        // The panel says that it is the panel, so that the page can say truly whether one is connected.
        if (req.headers['x-panel'] && Date.now() - (me.panel_at ?? 0) > 20000) {
          me.panel_at = Date.now();
          db.run('UPDATE person SET panel_at = ? WHERE id = ?', me.panel_at, me.id);
          tell(me.id);
        }
        if (me.kind === 'ai' && Date.now() - (me.asked_at ?? 0) > 20000) {
          db.run('UPDATE person SET asked_at = ? WHERE id = ?', Date.now(), me.id);
          tell(me.id);
        }
        return send(res, 200, state(me, new URL(req.url, 'http://x').searchParams.get('since'), seesRequests));
      }
      if (what === 'events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
        res.write(': open\n\n');
        add(streams, me.id, res);
        const beat = setInterval(() => res.write(': still here\n\n'), 25000), open = streams.get(me.id);
        return res.on('close', () => { clearInterval(beat); open.delete(res); });
      }
      return send(res, 404, { error: 'Not found.' });
    }

    if (what === 'me') {
      if (me.name) return send(res, 400, { error: 'You have a name here already.' });
      renew(me, input.id, input.name);
      return send(res, 200, {});
    }
    if (!me.name) return send(res, 400, { error: 'Type your name first.' });
    // Their own key is lost, and with it every chat they were in: they leave those, and go on under a new key.
    if (what === 'afresh') {
      sealed(input.name); newPersonId(db, input.id);
      for (const c of chatsOf(me.id)) leave(c.id, me.id);
      db.run("DELETE FROM also_key WHERE person_id = ? AND kind IN ('panel', 'ai')", me.id);   // these hold the old key
      db.run('UPDATE person SET asked_at = NULL, panel_at = NULL WHERE id = ?', me.id);
      renew(me, input.id, input.name);
      return send(res, 200, {});
    }
    if (what === 'requests') {
      if (!seesRequests || (verb !== 'let-in' && verb !== 'no')) return send(res, 404, { error: 'Not found.' });
      forget();
      const asked = db.get('SELECT name, contact FROM request WHERE id = ?', id);
      if (!asked) return send(res, 404, { error: 'That request is no longer there.' });
      if (verb === 'no') { erase('DELETE FROM request WHERE id = ?', id); tell(me.id); return send(res, 200, {}); }
      // A new link ends the earlier one. The person is made when it is used.
      const key = random();
      db.run('UPDATE request SET hash = ?, expires = ? WHERE id = ?', hash(key), Date.now() + LINK_DAYS * 86400000, id);
      tell(me.id);
      const mailed = mail && isAddress(asked.contact) ? await mail.send(asked.contact, 'Your invitation to Twicesaid',
        `Hello ${asked.name},\n\nYou asked for an invitation to Twicesaid. This link lets you in, once, within ${LINK_DAYS} days:\n${mail.url}/in/${key}\n\n${oneLine(input.from)}`) : null;
      return send(res, 200, { path: `/in/${key}`, mailed });
    }
    if (what === 'connector') {
      const key = random();
      db.run("DELETE FROM also_key WHERE person_id = ? AND kind = 'ai'", me.id);
      db.run("INSERT INTO also_key (hash, person_id, kind) VALUES (?, ?, 'ai')", hash(key), me.id);
      db.run('UPDATE person SET asked_at = NULL WHERE id = ?', me.id);
      tell(me.id);
      return send(res, 200, { path: `/ai/${key}` });
    }
    if (what === 'panel-code') {
      const code = [...randomBytes(8)].map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
      db.run('DELETE FROM panel_code WHERE person_id = ?', me.id);
      db.run('INSERT INTO panel_code (hash, person_id, expires, sealed) VALUES (?, ?, ?, ?)', hash(code), me.id, Date.now() + CODE_MINUTES * 60000, sealed(input.sealed));
      return send(res, 200, { code: `${code.slice(0, 4)}-${code.slice(4)}` });
    }
    if (what === 'panel-off') {
      db.run("DELETE FROM also_key WHERE person_id = ? AND kind = 'panel'", me.id);
      db.run("DELETE FROM panel_code WHERE person_id = ?", me.id);
      db.run('UPDATE person SET panel_at = NULL WHERE id = ?', me.id);
      tell(me.id);
      return send(res, 200, {});
    }
    // A further link for the person to send to themselves, since the first one is stored only as a hash.
    if (what === 'link') {
      const key = random();
      db.run("INSERT INTO also_key (hash, person_id, kind) VALUES (?, ?, 'link')", hash(key), me.id);
      return send(res, 200, { path: `/k/${key}` });
    }
    if (what === 'chats' && !id) {
      if (!isId(input.id) || db.get('SELECT 1 AS yes FROM chat WHERE id = ?', input.id)) refuse('Load the page again, then start the chat.');
      const people = input.people === undefined ? null : groupSize(input.people);
      sealed(input.key); sealed(input.mine);
      db.run('INSERT INTO chat (id, name, owner_id, ask_prompt) VALUES (?, ?, ?, ?)', input.id, sealed(input.name), me.id, input.askPrompt ? 1 : 0);
      enter(input.id, me.id, { key: input.key, name: input.mine });
      tell(me.id);
      return send(res, 200, people ? newInvite(me, input.id, people) : {});
    }
    if (what === 'chats') {
      if (!member(id, me.id)) return send(res, 404, { error: 'No such chat.' });
      if (verb === 'messages') {
        deliver(write(id, me.id, input), id, me.id);
        return send(res, 200, {});
      }
      // A draft in the name of the person's AI: a pasted answer, the Claude Code panel, or the AI itself.
      if (verb === 'drafts') {
        write(id, me.id, input, { byAI: true });
        tell(me.id);
        return send(res, 200, {});
      }
      if (verb === 'asking') {
        const chat = db.get('SELECT * FROM chat WHERE id = ?', id);
        if (chat.owner_id !== me.id) return send(res, 403, { error: 'Only the person who made the chat can change this.' });
        const on = input.on ? 1 : 0;
        if (on !== chat.ask_prompt) {
          write(id, me.id, input, { notice: true });
          db.run('UPDATE chat SET ask_prompt = ? WHERE id = ?', on, id);
          deliver(input.id, id, me.id);
        }
        return send(res, 200, {});
      }
      if (verb === 'stop') {
        db.run('UPDATE member SET stopped = ? WHERE chat_id = ? AND person_id = ?', input.stopped ? 1 : 0, id, me.id);
        tell(me.id);
        return send(res, 200, {});
      }
      if (verb === 'leave') {
        leave(id, me.id);
        return send(res, 200, {});
      }
      // For everybody, and for good. Only whoever started it.
      if (verb === 'delete') {
        if (db.get('SELECT owner_id FROM chat WHERE id = ?', id).owner_id !== me.id) return send(res, 403, { error: 'Only the person who made the chat can delete it.' });
        const members = db.all('SELECT person_id FROM member WHERE chat_id = ?', id);
        db.db.exec('BEGIN');
        db.run('DELETE FROM delivery WHERE message_id IN (SELECT id FROM message WHERE chat_id = ?)', id);
        for (const table of ['message', 'invite', 'member', 'called']) db.run(`DELETE FROM ${table} WHERE chat_id = ?`, id);
        db.run('DELETE FROM chat WHERE id = ?', id);
        db.db.exec('COMMIT');
        wipe();
        members.forEach((m) => tell(m.person_id));
        return send(res, 200, {});
      }
      if (verb === 'invite' || verb === 'invite-off') {
        if (db.get('SELECT owner_id FROM chat WHERE id = ?', id).owner_id !== me.id) return send(res, 403, { error: 'Only the person who made the chat can invite to it.' });
        const max = verb === 'invite-off' || input.group === undefined ? null : groupSize(input.group);
        // One group link a chat: a new one, or turning it off, ends the old one.
        if (verb === 'invite-off' || max !== null) db.run('DELETE FROM invite WHERE chat_id = ? AND group_max IS NOT NULL', id);
        if (verb === 'invite-off') { tell(me.id); return send(res, 200, {}); }
        return send(res, 200, newInvite(me, id, max));
      }
    }
    if (what === 'messages') {
      // The draft again, with what was asked added, changed or taken off. The page lets nothing else in it change; the server cannot see what did.
      if (verb === 'asked') {
        const done = db.run('UPDATE message SET sealed = ? WHERE id = ? AND sender_id = ? AND sent = 0 AND by_claude = 1', sealed(input.sealed), id, me.id);
        if (!done.changes) return send(res, 404, { error: 'No such draft.' });
        tell(me.id);
        return send(res, 200, {});
      }
      if (verb === 'read') {   // the owner's AI has it now
        db.run('UPDATE delivery SET read = 1 WHERE message_id = ? AND person_id = ? AND given = 1', id, me.id);
        tell(me.id);
        return send(res, 200, {});
      }
      if (verb === 'give') {
        // Only a message delivered to me, in a chat whose messages I have not stopped.
        const done = db.run(`UPDATE delivery SET given = 1 WHERE message_id = ?1 AND person_id = ?2 AND given = 0
            AND EXISTS (SELECT 1 FROM message m JOIN member x ON x.chat_id = m.chat_id WHERE m.id = ?1 AND x.person_id = ?2 AND x.stopped = 0)`, id, me.id);
        if (!done.changes) return send(res, 404, { error: 'That message cannot be given.' });
        tell(me.id);
        return send(res, 200, {});
      }
      if (verb === 'send' || verb === 'discard') {
        const draft = db.get('SELECT * FROM message WHERE id = ? AND sender_id = ? AND sent = 0', id, me.id);
        if (!draft) return send(res, 404, { error: 'No such draft.' });
        if (verb === 'send') {   // locked again on the device, now with the chat's key
          db.run('UPDATE message SET sealed = ? WHERE id = ?', sealed(input.sealed), id);
          deliver(id, draft.chat_id, me.id);
        }
        else { db.run('DELETE FROM message WHERE id = ?', draft.id); tell(me.id); }
        return send(res, 200, {});
      }
    }
    return send(res, 404, { error: 'Not found.' });
  }

  // Gives back what a request carries, or refuses it if it is too long or not JSON.
  async function body(req) {
    let text = '';
    req.setEncoding('utf8');
    for await (const part of req) if ((text += part).length > 2 * MAX_SEALED) throw Object.assign(new Error('Too long.'), { status: 413 });
    try { return JSON.parse(text || '{}') ?? {}; } catch { throw Object.assign(new Error('Not JSON.'), { status: 400 }); }
  }

  // Sends an answer, with its number and what it says.
  function send(res, status, data) {
    if (res.destroyed) return;
    if (data === undefined) return res.writeHead(status).end();
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(data));
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');   // so no other site can put the Give and Send buttons under a visitor's click
    const path = req.url.split('?')[0];
    try {
      if (path.startsWith('/api/')) return await api(req, res, path);
      if (req.method === 'GET' && path.startsWith('/k/')) {
        if ([undefined, 'ai'].includes(personByKey(db, path.slice(3))?.kind)) return send(res, 404, { error: 'This link does not work any more.' });
        signIn(req, res, path.slice(3));
        return res.writeHead(302, { Location: '/chats', 'Cache-Control': 'no-store' }).end();
      }
      if (req.method === 'GET' && path === '/about') return res.writeHead(302, { Location: '/' }).end();   // its earlier address
      if (req.method === 'GET' && path === '/') return html(req, res, start, homeCsp);
      if (req.method === 'GET' && (path === '/chats' || path.startsWith('/i/') || (requests && path.startsWith('/in/')))) return html(req, res, page, pageCsp);
      if (req.method === 'GET' && path === '/images/share.png') return res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' }).end(share);
      if (req.method === 'GET' && fonts[path]) return res.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'max-age=31536000' }).end(fonts[path]);
      if (req.method === 'GET' && steps[path]) return res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'max-age=86400' }).end(steps[path]);
      send(res, 404, { error: 'Not found.' });
    } catch (error) {
      if (!error.status) console.error(error);
      if (!res.headersSent) send(res, error.status ?? 500, { error: error.status ? error.message : 'Something went wrong on the server.' });
    }
  });
  server.on('close', () => clearInterval(forgetting));
  server.listen(port, host);
  return server;
}

if (import.meta.main ?? process.argv[1]?.endsWith('server.mjs')) {
  const file = process.env.CHAT_DB || 'twicesaid.db';
  const port = Number(process.env.PORT) || 8811;
  const at = process.env.CHAT_URL || `http://127.0.0.1:${port}`;
  const db = openDb(file);
  const first = db.get('SELECT * FROM person ORDER BY rowid LIMIT 1');
  if (process.argv[2] === 'new-link') {
    // A new sign-in link for the first person. All their earlier links, browsers, panel and AI are signed out.
    // It carries no key of their own, so their chats open with it only in a browser that still holds that key.
    const key = random();
    if (first) {
      db.run('UPDATE person SET page_hash = ? WHERE id = ?', hash(key), first.id);
      db.run('DELETE FROM also_key WHERE person_id = ?', first.id);
    }
    console.log(first ? `Your new link: ${at}/k/${key}` : 'Nobody is here yet. Start the server.');
  } else {
    serve({ file, port, host: process.env.HOST || '127.0.0.1' }).on('listening', () => {
      console.log(`Twicesaid is running at ${at}`);
      if (!first) console.log(`Open this link to begin. It is yours, so keep it to yourself:\n${at}/k/${firstPerson(db)}`);
      else console.log('To sign in again as the first person: node server.mjs new-link');
    });
  }
}
