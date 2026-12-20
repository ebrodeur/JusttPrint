#!/usr/bin/env node
'use strict';

// JusttPrint Grab (fork): the extension's page and download rules (extension/sites.js), what the
// server fetches from (src/server/grab.js), and the extension zip (src/server/grab-extension.js).

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { unzipSync, strFromU8 } = require('fflate');
const sites = require('../extension/sites');
const { grabbable, grabName } = require('../src/server/grab');
const { buildExtensionZip } = require('../src/server/grab-extension');

function test(name, fn) {
  try {
    fn();
    console.log(`ok ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}:`, err.stack || err.message);
    process.exitCode = 1;
  }
}

test('model pages of the three sites, and nothing else', () => {
  assert.deepStrictEqual(sites.modelPage('https://makerworld.com/en/models/1234567-blv-riser?from=search#profileId-99'), {
    site: 'makerworld',
    label: 'MakerWorld',
    id: '1234567',
    url: 'https://makerworld.com/en/models/1234567-blv-riser'
  });
  assert.strictEqual(sites.modelPage('https://makerworld.com/models/42').id, '42');
  assert.strictEqual(sites.modelPage('https://www.printables.com/model/973855-t5-clip/files').site, 'printables');
  assert.strictEqual(sites.modelPage('https://www.printables.com/de/model/973855').id, '973855');
  assert.strictEqual(sites.modelPage('https://www.thingiverse.com/thing:7418273/files').id, '7418273');
  for (const other of ['https://makerworld.com/en/collections/1', 'https://www.printables.com/@someone', 'https://example.com/model/1', '']) {
    assert.strictEqual(sites.modelPage(other), null, other);
  }
});

test("downloads from the sites' file servers", () => {
  assert.ok(sites.isSiteFile('https://files.printables.com/media/prints/973855/stls/x.stl'));
  assert.ok(sites.isSiteFile('https://or-cloud-makerlab-prod.s3-accelerate.amazonaws.com/a.zip?sig=1'));
  assert.ok(sites.isSiteFile('https://public-cdn.bblmw.com/x.3mf'));
  assert.ok(!sites.isSiteFile('https://example.com/x.stl'));
  assert.ok(!sites.isSiteFile('blob:https://makerworld.com/123'));
  assert.strictEqual(sites.fileNameOf('/Users/me/Downloads/clip (1).stl'), 'clip (1).stl');
  assert.strictEqual(sites.fileNameOf('C:\\Users\\me\\Downloads\\clip.stl'), 'clip.stl');
});

test('the server fetches only from the sites, over https', () => {
  assert.ok(grabbable('https://files.printables.com/media/x.stl'));
  assert.ok(grabbable('https://makerworld.bblmw.com/makerworld/model/x.zip'));
  assert.ok(!grabbable('http://files.printables.com/media/x.stl'), 'not plain http');
  assert.ok(!grabbable('https://evil.example/x.stl'));
  assert.ok(!grabbable('https://user:pw@files.printables.com/x.stl'));
  assert.ok(!grabbable('https://printables.com.evil.example/x.stl'));
  assert.ok(!grabbable('file:///etc/passwd'));
});

test("the file's name: the browser's, else the address's", () => {
  assert.strictEqual(grabName('heavy-duty-clip.stl', 'https://files.printables.com/a/b.stl'), 'heavy-duty-clip.stl');
  assert.strictEqual(grabName('', 'https://files.printables.com/a/Heavy%20Clip.stl?sig=1'), 'Heavy Clip.stl');
  assert.strictEqual(grabName('../../etc/passwd', 'https://files.printables.com/x'), 'passwd');
});

test('the extension zip: every file under "JusttPrint Grab/", with this address', () => {
  const dir = path.join(__dirname, '..', 'extension');
  const files = unzipSync(new Uint8Array(buildExtensionZip(dir, 'http://192.168.20.10:5000')));
  const manifest = JSON.parse(strFromU8(files['JusttPrint Grab/manifest.json']));
  assert.strictEqual(manifest.manifest_version, 3);
  assert.deepStrictEqual(JSON.parse(strFromU8(files['JusttPrint Grab/config.json'])), { server: 'http://192.168.20.10:5000' });
  // Everything the manifest names is in the zip.
  const named = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...manifest.content_scripts.flatMap((c) => c.js),
    ...Object.values(manifest.icons)
  ];
  for (const name of named) assert.ok(files[`JusttPrint Grab/${name}`], name);
  assert.ok(fs.readFileSync(path.join(dir, 'background.js'), 'utf8').includes("importScripts('sites.js')"));
});
