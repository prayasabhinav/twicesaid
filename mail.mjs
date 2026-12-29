// Mail, where the person who runs this server has set it up: an alert to them when somebody asks for an invitation, and the
// invitation itself when they press Let in. It goes through Gmail's API with a key that can send mail and cannot read any.
const { CHAT_URL, CHAT_NOTIFY_TO, CHAT_GMAIL_CLIENT_ID, CHAT_GMAIL_CLIENT_SECRET, CHAT_GMAIL_REFRESH_TOKEN } = process.env;

// One plain address and nothing else, so that what a visitor typed cannot add a header or a second recipient.
export const isAddress = (text) => /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(text);

const base64 = (text) => Buffer.from(text, 'utf8').toString('base64');
export const rawMessage = (to, subject, text) => Buffer.from([
  `To: ${to}`, `Subject: =?UTF-8?B?${base64(subject)}?=`, 'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64(text).replace(/.{76}/g, '$&\r\n'),
].join('\r\n')).toString('base64url');

async function google(url, options) {
  const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(10000), ...options });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

// True once Gmail has taken the message, false if it did not. It never throws: a mail that fails must not cost a request.
async function send(to, subject, text) {
  try {
    const { access_token } = await google('https://oauth2.googleapis.com/token', { body: new URLSearchParams({
      client_id: CHAT_GMAIL_CLIENT_ID, client_secret: CHAT_GMAIL_CLIENT_SECRET, refresh_token: CHAT_GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token' }) });
    await google('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ raw: rawMessage(to, subject, text) }) });
    return true;
  } catch (e) {
    console.error(`A mail was not sent: ${e.message}`);   // the address is left out of the log
    return false;
  }
}

// All five settings, or no mail at all.
export const mailFromSettings = CHAT_URL && CHAT_NOTIFY_TO && CHAT_GMAIL_CLIENT_ID && CHAT_GMAIL_CLIENT_SECRET && CHAT_GMAIL_REFRESH_TOKEN
  ? { send, notify: CHAT_NOTIFY_TO, url: CHAT_URL.replace(/\/$/, '') } : null;
