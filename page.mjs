// Puts the two pages of Twicesaid together from the files that are public: the chat page, and the start page.
// The server uses it to send them. check.mjs uses the very same steps to work out what an honest server ought to send, and own-page.mjs to give a person the page without asking a server for it.
// Without it there would be no page, and nothing to compare a page with.
//
// SCHEMATIC
//
//   public/index.html, public/home.html, client.mjs, words.mjs, vendor/        the files, as anybody can read them on GitHub
//         |
//         v
//   pages()       puts them together: read() takes each file, example() takes the worked example out of the start page,
//         |     and seeing() takes what lets a person see through a page out of the chat page
//         |
//         v
//   { page, home }   the same letters every time. Only __ORIGIN__ is left open, for the address of the server
//         |
//         |-- fingerprint()   a short number that stands for all the code in a page
//         '-- rule()          what a browser is told to hold the page to, with that number in it
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { forAI, framed, merge } from './words.mjs';

// Given a file's name, gives back what is in it.
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');

// Given where the Claude Code panel is installed from, and whether strangers may ask to join, gives back the chat page and the start page.
export function pages({ panel = 'prayasabhinav/twicesaid', requests = false } = {}) {
  // The worked example is written once, in the start page, and the chats show it to somebody who has none yet.
  const homeFile = read('./public/home.html'), client = read('./client.mjs').replaceAll(/^export /gm, ''), qr = read('./vendor/qrcode-generator-2.0.4.js');
  // Given two marks in the start page, gives back what stands between them.
  const example = (from, to) => homeFile.split(from + '\n')[1].split(to)[0];
  const page = read('./public/index.html').replace('/*QR*/', () => qr).replace('/*CLIENT*/', () => client).replace('/*SHARED*/', () => [forAI, framed, merge].join('\n'))
    .replace('/*EXAMPLE*/', () => example('/*EXAMPLE*/', '/*END*/')).replace('<!--EXAMPLE-->', () => example('<!--EXAMPLE-->', '<!--END-->')).replace('//EXAMPLE', () => example('//EXAMPLE', '//END'));
  // Seeing through is written once, in the chat page, between marks. Given the mark that begins such a part and the one that ends it, gives back all of them, for the start page.
  const seeing = (from, to) => page.split(`${from}\n`).slice(1).map((s) => s.split(to)[0]).join('');
  // The start page draws the same scenes as the chats, taken from their page.
  const drawing = /<template id="picture">[\s\S]*?<\/template>/.exec(page)[0];
  const home = homeFile.replace('<!--PICTURE-->', () => drawing).replace('/*SEE*/\n', () => seeing('/*SEE*/', '/*ENDSEE*/')).replace('//SEE\n', () => seeing('//SEE', '//ENDSEE'))
    .replace('/*PIC*/', () => page.split('\n').filter((line) => line.startsWith('.pic')).join('\n')).replaceAll('__PANEL__', () => panel);
  return { page, home: requests ? home : home.replace(/ *<!--ask-->[\s\S]*?<!--\/ask-->\n/g, '') };
}
// Given a page, gives back the SHA-256 of all its code, as text. If one letter of the code were different, this would be too.
export const fingerprint = (html) => createHash('sha256').update(html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '').digest('base64');
// Given a page, gives back the rule a browser is to hold it to: run only this page's own code, and ask nothing of any other site.
export const rule = (html) => `default-src 'none'; script-src 'sha256-${fingerprint(html)}'; style-src 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'`;
