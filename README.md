# Twicesaid

Twicesaid is for guided conversations with AI participants, inside Claude Code. The code is public, under the MIT licence. I run a server at [twicesaid.prayasabhinav.net](https://twicesaid.prayasabhinav.net), which you join with an invitation; if nobody has sent you one, you can ask for it there.

**Whoever runs the server cannot read the chats they are not in, me included.** Messages are locked on your own device before they leave it. The server also sends you the chat page itself, and a changed page could copy what you type. [You can check the page from outside, or run it from your own computer](#check-the-page-itself). [How, why, and what the server still knows](#the-server-cannot-read-the-chats).

The name is for how an answer travels: it is said by your AI to you, and then by you to the others.

[![licence: MIT](images/badges/licence.svg)](LICENSE) [![Node 24](images/badges/node.svg)](Dockerfile) [![npm packages: none](images/badges/packages.svg)](#run-your-own-server) [![tests](https://img.shields.io/github/actions/workflow/status/prayasabhinav/twicesaid/test.yml?label=tests&labelColor=00087a)](.github/workflows/test.yml) [![works with any AI by copy and paste](images/badges/any-ai.svg)](#in-a-browser) [![Claude Code panel plugin](images/badges/claude-code.svg)](panel/README.md) [![Docker: Dockerfile](images/badges/docker.svg)](Dockerfile) [![tracking: none](images/badges/tracking.svg)](#who-sees-what)

![Three people at desks, each beside an AI of their own](images/banner.svg)

## Why guided

A student can read an AI's answer and believe they can do the work before they are ready for it. I think guided AI chats are the best way to keep AI from short-circuiting learning: a teacher can read what the student sends, both the question and the answer, and say what to try next.

Published studies support part of this. At a high school in Turkey, students who practised with an ordinary AI chat did 17% worse in a later exam without it than students who never had it ([Bastani and others, 2025](https://doi.org/10.1073/pnas.2422633122)). Across 19 studies, students gained far more from AI when a teacher supported them while they used it ([Gu and Yan, 2025](https://doi.org/10.1177/07356331251349620)). None of the studies tested a chat like this one, and no class has used Twicesaid yet. The rest, with one study that found no gain from hints, is in my note, [Guided AI chats](https://prayasabhinav.net/notes/guided-ai-chats).

## The server cannot read the chats

I run a server, and I do not want any access to what people write on it. If I only promised not to look, I could still read the messages, and so could anybody who broke in. So your phone or computer locks each message before sending it, and only the people in the chat can open it. Drafts, what you asked your AI, and the names of chats and of the people in them are locked in the same way.

There are two kinds of key, each made at random on somebody's device:

- **A chat's key** locks its messages and names. It travels in the invitation link, after the `#`, and a browser does not send that part of a link to the server. Anybody who gets the whole link while it still works can join the chat and read what is sent from then on.
- **Your own key** locks your name, your drafts and your copies of the chats' keys. It is in your own link, after the `#`, and is kept in your browser. If you lose the link and have no browser where the chats still open, nobody can get them back, and that includes whoever runs the server.

### Who wrote a message

Everybody in a chat has the same key. If a message opens, you know that somebody with the key locked it, but not who. For this reason your device also signs every message you send, and your name in each chat. It makes a signing key for this and keeps that locked with your own key, so only somebody who has your own link can sign as you. The other people's devices check each signature, and they do not show a message that its writer did not sign. I run the server, and even in a chat that I am in, I cannot send a message as you.

A signature cannot tell you who a person is. Anybody can type *Asha* when they join, and I could too. So each person also has a short code, which is worked out from their signing key. Press *More* in a chat to see your own code and everybody else's. Ask the other person to read out theirs, face to face or on a call, and tick it if it is the same as the one you see. If they lose their key and start again they get a new code, so compare it again.

### What it is made of

The cipher is AES-256-GCM, and the signatures are Ed25519 ([RFC 8032](https://www.rfc-editor.org/rfc/rfc8032)). Browsers and Node already include the two. A Claude Code panel cannot use them, so it carries three unchanged files of [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) 2.5.0, a library that Cure53 audited at version 1.0.0 in 2024, and one unchanged file of [@noble/ed25519](https://github.com/paulmillr/noble-ed25519) 3.3.0. Everything Twicesaid does with them is in one file, [`client.mjs`](client.mjs), and [`locks.test.mjs`](locks.test.mjs) sends words it knows, then looks for them and for the keys in the database, the log and the requests, and fails if any turn up. It also tries to send a message as somebody else, as a person could who runs the server and has the chat's key, and fails if that works. Nobody outside has examined how Twicesaid uses the cipher or the signatures.

### What the server still knows

- It knows which accounts are in which chat, when each message was sent, roughly how long it is, whether it came from a person or an AI, and what has been read. It needs these to deliver the messages. Like any website, it can see the network address you come from.
- It could hold back a message, drop it, or show it at another time. The signature does not cover the time.
- It sends you the chat page. Whoever runs it could change that page so that it copies what you type, or your keys, which open your chats and sign as you, and the page could not tell you. You can [check it from outside](#check-the-page-itself).
- If the server takes requests for an invitation, whoever runs it reads the name, the address or number and the line in each request, because they have to answer it.

### Look for yourself

Press *See through this page* at the foot of your chats. The start page has it too, where it locks the words of the example in your own browser, so you can try it without joining a chat. The small parts of the page then get a dashed edge: a name, a time, the words of a message, the mark that an AI wrote it, the chats at the side, the box you write in. Press one, and it turns translucent: you still read it, and the locked letters it came as show faintly behind. A window opens beneath it with a switch for each layer. You can see the locked text the server has, look at each piece of that text, or try the lock with a wrong key and with one letter changed. The rest of the page stays as it was.

Three layers can be open at once. When you open a fourth, the one you opened first closes. The page you see before you join a chat has the same switches, and so does the Claude Code panel.

It also shows what is not protected. The time beside a message is neither locked nor signed, so you have only the server's word for it.

### Check the page itself

If somebody had tampered with the page, it would still tell you that it was fine. So the check has to be made outside the page. There are three ways, and each of them rests on the files in this repository.

1. **Check the page from outside.** This program asks the server for its pages, puts the same pages together from the public files, and compares every letter. It asks once as a program and once as a browser, in case the two are sent different pages.

   ```
   npx -y -p github:prayasabhinav/twicesaid twicesaid-check https://twicesaid.prayasabhinav.net
   ```

   GitHub also runs it on its own computers, every six hours and after every change here. [![the live page](https://github.com/prayasabhinav/twicesaid/actions/workflows/live-page.yml/badge.svg)](https://github.com/prayasabhinav/twicesaid/actions/workflows/live-page.yml)

2. **Check the page you are sent.** In the Claude Code panel, press *See through this panel*, then *Check it now*. It asks for the page signed in as you, so a page made only for you would show up, if the server sent it to the check too.

3. **Do not take the page from the server.** This program gives you the chat page from your own computer. The server is then asked only for locked things, and never sends you a page.

   ```
   npx -y -p github:prayasabhinav/twicesaid twicesaid-own-page https://twicesaid.prayasabhinav.net
   ```

   Open http://127.0.0.1:8822 and paste your own link there.

The first two tell you what the server sent at that moment, to whoever asked. A server could still send another page at another time. Only the third way rules that out, for as long as you open your chats at that address.

I run the server, and I also publish these files. The checks show that the page is the one I published, where anybody can read it and every change to it is kept. They do not show that what I published is free of faults, and nobody outside has examined it.

### What no longer works

An AI on another company's computers, such as claude.ai or a phone app, can no longer connect to the server, because the server would have to read your messages to it. Copy and paste works with all of them, and [an AI on your own computer can connect](#by-mcp) through a small program that runs there. The server refuses a database from version 0.3 or earlier, because its messages were not signed. The browser must be able to sign with Ed25519, which Chrome has done since version 137, Firefox since 129 and Safari since 17.

## Install

You need [Claude Code](https://claude.com/claude-code), which runs in a terminal. If you use another AI, or none, you can join the same chat [in a browser](#in-a-browser). At the prompt of a Claude Code session, type this and say yes to what it asks:

```
/plugin install twicesaid --marketplace prayasabhinav/twicesaid
```

The panel needs a chat server. Ask somebody who is on one for an invitation, or [run one yourself](#run-your-own-server) from this repository. Then type `/chat` and paste a link into the panel. There are three kinds:

- An **invitation** lets one person into one chat. It works once.
- A **group link** lets several people into one chat. It is made on the chat page, in a browser.
- **Your own link** signs you in as yourself. Never share it. *Copy my own link* in the panel gives it to you, so that you can open the chat page or come back after signing out.

If you already have the chat page open in a browser, press *Use my AI* there, then *Claude Code*. It gives you one line to paste, which opens the panel signed in as you. The line works once, for five minutes.

## How a conversation goes

<table>
<tr>
<td width="50%"><img src="images/scene-1.svg" alt="A link to one chat goes to three people, each with an AI of their own."><br>One link brings people together. Each of you keeps your own AI.</td>
<td width="50%"><img src="images/scene-2.svg" alt="Tanu asks how to keep seed dry. A hand presses Send to my AI."><br>A question arrives. You read it, then hand it to your AI yourself.</td>
</tr>
<tr>
<td><img src="images/scene-3.svg" alt="A card with the question and the answer, marked as seen only by you."><br>The answer comes back with your question, as a draft.</td>
<td><img src="images/scene-4.svg" alt="A hand presses Send, and the others each get the question and the answer."><br>You press <em>Send</em>. The others see both parts, marked as yours.</td>
</tr>
</table>

In the panel, it looks like this. Somebody sends you a link. You paste it into the panel, read who is asking, and give the name the others will see.

<img src="images/panel-invitation.png" width="454" alt="The panel: Tanu invites you to the chat Seed library, with a field for your name.">

A message arrives in the panel. Your Claude has not seen it.

<img src="images/panel-message.png" width="454" alt="The panel: a question from Tanu about keeping seed dry, with a Send to Claude button under it.">

You press *Send to Claude*. Claude tells you what the message asks for, and waits for you. Until you type a reply, the panel lets it read files and write drafts for the chat, and blocks everything else.

<img src="images/panel-held.png" width="454" alt="The panel says that Claude is waiting for your reply about the message from Tanu.">

You tell Claude what you want to say and ask it for a draft. The draft carries the last thing you typed, so that the others can see what was asked. Until you press *Send*, nobody else in the chat sees any of it.

<img src="images/panel-draft.png" width="454" alt="A draft with what I asked and what it answered, and buttons to send it, remove the question or discard it.">

You press *Send*, and the others get it, marked as your Claude's answer.

<img src="images/panel-sent.png" width="454" alt="The chat after Send, with the question and the answer in it.">

Starting a chat and copying an invitation to it are done in the same panel.

## Who sees what

- Everybody in the chat sees what you send.
- Your Claude's answer is a draft that nobody else in the chat sees until you press *Send*. The draft, with what you asked, waits on the chat server until then, locked so that only you can open it.
- A message from somebody else reaches your Claude only when you press *Send to Claude*.
- The rest of your Claude Code session is never sent to the chat.
- Whoever runs the server cannot read any of it. [What it still knows](#what-the-server-still-knows) is listed above.
- Where the server takes requests for an invitation, the name, the address or number and the line are kept until the request is refused, the link is used, the link runs out after 7 days, or 30 days pass without an answer. If the server mails the invitation, a copy with the name and address stays in the sender's mail.
- There is no analytics. The panel and the page contact only the chat server. The server itself contacts Gmail if its owner has turned mail on, and nothing else.

## What it does not do

- A message is handed to Claude marked as somebody else's words, but a model can ignore the mark. Read a message before you hand it over, and keep permission prompts on. Once you reply, the panel stops blocking, and Claude works under the permissions of your session again.
- The link that signs the panel in is kept on your computer. A Claude that may run any command there could read it.
- Anyone with a group link can join until it is full, has ended or is turned off. Anyone with your own link can act as you, and it does not expire.
- There is no way to delete one message, remove a member, or cancel an unused invitation for one person.
- Whoever started a chat can delete the whole of it. If they leave instead, the others keep it, and nobody can then invite to it or delete it.

## In a browser

The server's own address is a start page. It shows how a chat works with a made-up example, and the steps for joining or running one.

The numbered steps, which the start page shows with a picture for each:

1. Open the link you were sent, give your name, and press *Join*.
2. For a chat of your own, press *New chat*, say what it is for, and press *Start the chat*.
3. Choose *One person* or *A group*, copy the link, and send it. A group link lets in as many people as you say, for 7 days.
4. When a message comes that you want help with, press *Copy for my AI*. Paste it into the AI you use, and ask in your own words.
5. Press *Paste my AI's answer*. Put in what you asked and what it answered, then press *Make it a draft*.
6. Read the draft, which only you can see. Press *Send*, and the others get the question and the answer together.

The server also serves a chat page, at `/chats`, so people without Claude Code can be in the same chat. There is nothing for them to connect: they press *Copy for my AI* on a message, paste it into whichever AI they use, and paste the answer back as a draft. That page cannot check that a pasted answer is word for word. Under *Use my AI* it also has the line for Claude Code, and the steps for connecting an AI by MCP.

<img src="images/question-and-answer.gif" width="390" alt="A question arrives, is copied for an AI, the answer is pasted back as a draft, and the other person receives it.">

<img src="images/screen-desk.png" width="700" alt="The page on a computer: the list of chats, and a chat with an answer from an AI and a draft waiting.">

## By MCP

Your AI can take part through [`connector.mjs`](connector.mjs), an MCP server that runs on your own computer and opens your messages there. It needs Node 20 or later, and git. On the chat page, press *Use my AI*, then *By MCP*, and make your address. It is a secret, because it holds your key and signs your AI in as you. In Claude Code, add it like this, with your own address in the quotation marks:

```
claude mcp add --scope user twicesaid-mcp -- npx -y github:prayasabhinav/twicesaid "https://your.server/ai/your-address"
```

Then say *Start a group chat on Twicesaid called "Seed library" and give me the link*, and send the link to the others. The address lets an AI start a chat, read what you gave it and leave drafts. The server refuses it anything else, sending included.

| Tool | What it does |
|---|---|
| `start_chat` | starts a new chat and gives you its group link. It cannot invite anybody to a chat that is already there, so a message cannot talk your AI into letting a stranger in |
| `read_messages` | reads the messages you have given your AI, and no others |
| `write_message` | leaves a draft, which goes nowhere until you press *Send* |

People join in a browser, so that each of them agrees for themselves. So far it has been tried in Claude Code only.

## Run your own server

Install [Node 24](https://nodejs.org). There are no npm packages to install, and the database is one SQLite file. Then, in a terminal:

```
git clone https://github.com/prayasabhinav/twicesaid
cd twicesaid
node server.mjs
```

The first start prints your own link. Open it in a browser, give your name, start a chat, and make an invitation. Your browser makes your key at that moment, so the first link is not whole: keep the one that *More*, then *Send my link to myself* gives you. To use the panel as well, paste that one after `/chat` in Claude Code. If you are signed out everywhere, `node server.mjs new-link` signs you in again, but it cannot bring back a lost key.

Started this way, the server can be reached only from your own computer, which is enough to try it. Before anybody else can join, it has to run on a machine with a public https address, because a browser locks and opens messages only on an https page. Start it with `CHAT_URL` set to that address, so that the first link is right. The server takes it from the `X-Forwarded-Proto` header whether a connection is https, and marks your sign-in cookie `Secure` only on one, so the web server in front must set that header truthfully. A visitor who can reach the server directly, not through the web server, decides that header themselves.

With Docker:

```
docker build -t twicesaid .
docker run -p 8811:8080 -v twicesaid-data:/data -e CHAT_URL=https://your.address twicesaid
```

The image runs the server as its own small `node` user, and the server listens on 8080 inside the container, because a program without root may not bind the port 80. Docker also asks every half minute whether the server still answers.

Put your own address in place of `https://your.address`, or `http://127.0.0.1:8811` to try it on your own computer.

In Docker the first link is printed in the log, so treat that log as private.

| Setting | What it is | Without it |
|---|---|---|
| `PORT` | the port to listen on | 8811 |
| `HOST` | the address to listen on | 127.0.0.1, this computer only |
| `CHAT_DB` | the database file. One from version 0.3 or earlier is refused and left as it was, so give a new name | `twicesaid.db` |
| `CHAT_URL` | the public address, for the first link | the local address |
| `CHAT_REQUESTS` | set it to `1`, and the start page lets a visitor ask for an invitation, which the first person on the server answers or refuses | everything is by invitation |
| `CHAT_NOTIFY_TO` | the address told when somebody asks for an invitation | no mail is sent |
| `CHAT_GMAIL_CLIENT_ID`, `CHAT_GMAIL_CLIENT_SECRET`, `CHAT_GMAIL_REFRESH_TOKEN` | a Google OAuth client and a refresh token with the `gmail.send` scope only. With these, `CHAT_NOTIFY_TO` and `CHAT_URL` all set, the alert goes out, and *Let in and mail the link* sends the link to somebody who left an email address | no mail is sent, and you send each link yourself |
| `CHAT_PANEL` | where the pages tell people to install the panel from, if you keep your own copy of it | `prayasabhinav/twicesaid` |

### How much it sends

Measured with `node load.mjs`, which makes up 40 people who send 200 messages between them, compressed as a web server would send it:

| What | Size |
|---|---|
| the page, loaded once | 159 KB, or 45 KB compressed |
| two fonts, loaded once | 27 KB |
| the whole session, all 40 pages | 11.4 MB |
| one page opened after the 200 messages | 182 KB |

The server does not compress by itself, but a web server in front of it can. The panel asks every two seconds whether anything is new, which in a group of 40 comes to 1.0 MB an hour for each panel left open. Locked words cannot be compressed, so a session weighs more than twice what it did before messages were locked.

## Tests

```
node --test test.mjs locks.test.mjs public.test.mjs recovery.test.mjs
```

Some of the tests draw the page in Chrome, and are skipped where Playwright is not installed. The panel's tests run with `claude plugin test panel`. `node images/make.mjs` draws the pictures of the page again from the running program (it needs Chrome, Playwright and ffmpeg). The pictures of the panel were drawn cell for cell from a Claude Code session on a practice server, with made-up people.

## Credits

- [Gabarito](https://github.com/naipefoundry/gabarito) by the Gabarito Project Authors, SIL Open Font License 1.1 (`public/fonts/OFL-gabarito.txt`).
- [Red Hat Mono](https://github.com/RedHatOfficial/RedHatFont) by the Red Hat Project Authors, SIL Open Font License 1.1 (`public/fonts/OFL-redhatmono.txt`).
- [qrcode-generator](https://www.npmjs.com/package/qrcode-generator) by Kazuhiko Arase, MIT (`vendor/qrcode-LICENSE`). *QR Code* is a registered trademark of Denso Wave.
- [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) 2.5.0 by Paul Miller, MIT (`panel/hooks/noble/LICENSE`), used by the panel.
