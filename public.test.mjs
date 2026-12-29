// What has to hold before this folder is pushed: it goes by one name, and nothing private came with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const here = import.meta.dirname;
const files = readdirSync(here, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => relative(here, join(f.parentPath, f.name))).filter((f) => !f.startsWith('.git/') && !f.startsWith('panel/.claude-plugin/types/'));   // written by the plugin checker, and ignored by git
const read = (f) => readFileSync(join(here, f), 'utf8');
const isText = (f) => !/\.(png|gif|webp|woff2|db)$/.test(f) && !f.startsWith('vendor/');

test('the plugin, its marketplace and the install line agree on the name', () => {
  const name = (f) => JSON.parse(read(f)).name;
  for (const f of ['panel/.claude-plugin/plugin.json', 'panel/.claude-plugin/marketplace.json', '.claude-plugin/marketplace.json']) assert.equal(name(f), 'twicesaid', f);
  assert.match(read('README.md'), /\/plugin install twicesaid --marketplace prayasabhinav\/twicesaid/);
});

test('no placeholder is left, and nothing private is in the folder', () => {
  for (const f of files) {
    assert.doesNotMatch(f, /(^|\/)(data|earlier|shots)\/|BRIEF|my-link|\.local\./i, f);
    if (isText(f) && f !== 'public.test.mjs') assert.doesNotMatch(f + read(f).replace('googleapis.com/gmail/v1/users/me/', ''), /__(NAME|SLUG|OWNER)__|myplaceholder|agent.?chat|my-link\.local|\/Users\/|\/home\//i, f);
  }
});
