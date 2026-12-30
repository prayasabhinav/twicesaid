#!/usr/bin/env node
// Gives you the chat page from your own computer, so that the chat server never gets to send you one.
// The page and all its code come from the public files. The server is asked only for what is locked, and it is sent only what is locked.
//   npx -y -p github:prayasabhinav/twicesaid twicesaid-own-page https://…       then open http://127.0.0.1:8822 and paste your own link there
//
// SCHEMATIC
//
//   your browser, on this computer
//         |
//         v
//   ownPage()
//         |-- /chats, /i/...      the page, put together here by page.mjs, with the rule for it
//         |-- /fonts/...          the letters, from this copy too
//         '-- /api/..., /k/...    passOn(): to the chat server and back, unchanged. These carry locked things and your sign-in key, and no page and no code
//
//   main()   reads the address from the command line and starts it
import { createServer } from 'node:http';
import { readFileSync, realpathSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { pages, rule } from './page.mjs';

// Given a request and the chat server's address, asks the server the same thing and gives the browser its answer. An answer that is a page is not passed on.
async function passOn(req, res, at) {
  const headers = Object.fromEntries(['cookie', 'content-type'].filter((name) => req.headers[name]).map((name) => [name, req.headers[name]]));
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  const answer = await fetch(at + req.url, { method: req.method, headers, redirect: 'manual', signal: gone.signal, ...(req.method === 'POST' && { body: Readable.toWeb(req), duplex: 'half' }) });
  const kind = answer.headers.get('content-type') ?? '', isLocked = /^(application\/json|text\/event-stream)/.test(kind);
  if (answer.status === 302) res.setHeader('Location', '/chats');
  // The browser keeps the sign-in key for this computer's address. Without https here, some browsers would refuse one marked Secure.
  for (const cookie of answer.headers.getSetCookie()) res.setHeader('Set-Cookie', cookie.replace(/; Secure/i, ''));
  res.writeHead(answer.status, { 'Content-Type': isLocked ? kind : 'text/plain', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  if (!isLocked || !answer.body) return res.end();
  Readable.fromWeb(answer.body).on('error', () => res.end()).pipe(res);
}
// Given the chat server's address and a port, starts the page on this computer and gives back the server that sends it. Only this computer can reach it.
export function ownPage(at, port = 8822) {
  const { page } = pages(), html = page.replaceAll('__ORIGIN__', at), policy = rule(page);
  const server = createServer(async (req, res) => {
    // Another site could point its own name at this computer, so only this computer's own address is answered.
    if (req.headers.host !== `127.0.0.1:${server.address().port}`) return res.writeHead(403).end();
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    const path = req.url.split('?')[0], font = /^\/fonts\/(gabarito|redhatmono)\.woff2$/.exec(path)?.[1];
    try {
      if (path.startsWith('/api/') || path.startsWith('/k/')) return await passOn(req, res, at);
      if (path === '/') return res.writeHead(302, { Location: '/chats' }).end();
      if (font) return res.writeHead(200, { 'Content-Type': 'font/woff2' }).end(readFileSync(new URL(`./public/fonts/${font}.woff2`, import.meta.url)));
      if (path === '/chats' || /^\/in?\//.test(path)) return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': policy }).end(html);
      res.writeHead(404).end();
    } catch {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'The chat server cannot be reached.' }));
      else res.end();
    }
  });
  return server.listen(port, '127.0.0.1');
}
// Given the address typed after the command, starts the page and says where to open it.
function main(typed) {
  const at = /^(https:\/\/[\w.-]+(?::\d+)?|http:\/\/127\.0\.0\.1:\d+)\/?$/.exec(typed ?? '')?.[1];
  if (!at) { console.error('Give the address of a chat server, such as https://twicesaid.prayasabhinav.net'); process.exit(2); }
  ownPage(at).on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? 'It is running already. Open http://127.0.0.1:8822' : e.message); process.exit(1); })
    .on('listening', () => console.log(`Open http://127.0.0.1:8822 in your browser, and paste your own link there.\nThe page comes from this computer. ${at} is asked only for what is locked.\nLeave this running while you use it. Press Ctrl and C to stop.`));
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main(process.argv[2]);
