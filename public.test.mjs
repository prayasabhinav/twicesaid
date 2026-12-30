// What has to hold before this folder is pushed: it goes by one name, and nothing private came with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

// Given nothing, starts the connector as a person's own AI would, and gives back the version it names.
const versionNamed = () => {
  const own = Buffer.alloc(32, 7).toString('base64url');
  const out = execFileSync(process.execPath, [join(here, 'connector.mjs'), `https://example.invalid/ai/abc#${own}`],
    { input: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n', encoding: 'utf8' });
  return JSON.parse(out).result.serverInfo.version;
};

test('the package, the panel and the connector name the same version', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.equal(JSON.parse(read('panel/.claude-plugin/plugin.json')).version, version);
  assert.equal(versionNamed(), version);
});

test('in the container the server runs as the user "node", on the port the README gives', () => {
  const docker = read('Dockerfile');
  assert.match(docker, /chown -R node:node \/data && exec su node .*node server\.mjs/);
  const port = /PORT=(\d+)/.exec(docker)[1];
  assert.match(docker, new RegExp(`HEALTHCHECK .*127\\.0\\.0\\.1:${port}/`));
  assert.match(read('README.md'), new RegExp(`docker run -p \\d+:${port} `));
});
