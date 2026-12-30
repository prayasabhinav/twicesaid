#!/usr/bin/env node
// Asks a Twicesaid server for three of its pages, and says whether each is the same, letter by letter, as the page made from the files that came with this program.
// It also compares the rule for browsers that the server sends with each page. It runs on a person's own computer, outside the page, because a changed page could say that nothing was wrong.
// This line fetches it from GitHub and runs it:
//   npx -y -p github:prayasabhinav/twicesaid twicesaid-check https://…
//
// SCHEMATIC
//
//   the address of a server
//         |
//         v
//   compare()   asks for each page twice, once as a plain program and once with the words a browser sends: ask()
//         |     puts together the same pages from this copy of the files, with page.mjs; whole() fills in the server's address
//         |     holds the two against each other, letter by letter: differs()
//         v
//   main()      says of each page whether it is the same, and where the first difference is. It ends with 1 if anything differs.
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { fingerprint, pages, rule } from './page.mjs';

const BROWSER = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', Accept: 'text/html', 'Accept-Language': 'en-GB' };

// Given an address and what to say about who is asking, gives back the page that is sent and the rule sent with it.
async function ask(address, headers) {
  const res = await fetch(address, { headers, redirect: 'manual', cache: 'no-store' });
  return { status: res.status, text: await res.text(), rule: res.headers.get('content-security-policy') };
}
// Given what was sent and what it should be, gives back the number of the first line that is not the same, or 0 if every letter is.
export function differs(sent, right) {
  if (sent === right) return 0;
  const a = sent.split('\n'), b = right.split('\n');
  return a.findIndex((line, n) => line !== b[n]) + 1 || a.length + 1;
}
// Given a server's address, gives back one line for each time a page was asked for: which page, as whom, whether it is the same, and where it first differs.
export async function compare(at) {
  // Given a page as page.mjs makes it, fills in the server's own address, the one thing left open in it.
  const whole = (text) => text.replaceAll('__ORIGIN__', at);
  const { page, home } = pages(), asking = pages({ requests: true }).home;
  const found = [];
  for (const [path, name, rights] of [['/chats', 'the chat page', [page]], ['/i/check', 'the page of an invitation', [page]], ['/', 'the start page', [home, asking]]])
    for (const [as, headers] of [['a program', {}], ['a browser', BROWSER]]) {
      const got = await ask(at + path, headers), lines = rights.map((right) => differs(got.text, whole(right)));
      // The start page may show pictures of its own, so its rule has one word more. The rule has to be the right one too, or a browser would let other code in.
      const isRule = rights.some((right) => got.rule === rule(right) || got.rule === rule(right).replace('img-src', "img-src 'self'"));
      found.push({ name, as, same: got.status === 200 && lines.includes(0) && isRule, line: lines.includes(0) ? 0 : Math.max(...lines), print: fingerprint(got.text) });
    }
  return found;
}
// Given the address typed after the command, prints what was found, in words.
async function main(typed) {
  const at = /^(https:\/\/[\w.-]+(?::\d+)?|http:\/\/127\.0\.0\.1:\d+)\/?$/.exec(typed ?? '')?.[1];
  if (!at) { console.error('Give the address of a chat server, such as https://twicesaid.prayasabhinav.net'); return 2; }
  const found = await compare(at).catch(() => null);
  if (!found) { console.error(`${at} cannot be reached.`); return 2; }
  for (const f of found) console.log(`${f.same ? 'The same  ' : 'DIFFERENT '} ${f.name}, asked for as ${f.as}${f.same ? '' : f.line ? `, from line ${f.line}` : ', in the rule sent with it'}`);
  const isSame = found.every((f) => f.same);
  console.log(`\nThe number of the chat page's code: ${found[0].print}\nThe number of the start page's code: ${found[4].print}\n`);
  console.log(isSame ? `${at} sent this computer exactly the pages that are in this copy of the public files.\nIt does not show what the server sends to somebody else, or at another time, or that the public files are free of faults.`
    : `${at} does not send the pages that are in this copy of the public files. It may be running an older or a newer version. If not, somebody has changed its pages, and they should not be trusted.`);
  return isSame ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = await main(process.argv[2]);
