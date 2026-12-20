'use strict';

// MakerWorld's model files added by hand (src/server/makerworld-zip.js): a zip unpacked into the
// model's folder, keeping its folders, and its files matched to MakerWorld's list.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync, strToU8 } = require('fflate');
const zipper = require('../src/server/makerworld-zip');

async function main() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jp-mw-zip-')));
  const target = path.join(tmp, 'Riser');
  fs.mkdirSync(target);

  // --- Entry names: nothing climbs out, hidden files and macOS copies are skipped ---
  assert.strictEqual(zipper.safeEntryPath('for X2D/Drawer v4.stl'), 'for X2D/Drawer v4.stl');
  assert.strictEqual(zipper.safeEntryPath('a\\b\\c.stl'), 'a/b/c.stl', 'Windows separators');
  assert.strictEqual(zipper.safeEntryPath('./a//b.stl'), 'a/b.stl');
  for (const bad of ['../evil.stl', 'a/../../evil.stl', '__MACOSX/a/._b.stl', 'a/.DS_Store', '.hidden/x.stl', '', 'a/\u0001.stl']) {
    assert.strictEqual(zipper.safeEntryPath(bad), null, bad);
  }

  // --- One folder holding everything is dropped, unless it is one of MakerWorld's folders ---
  assert.deepStrictEqual(zipper.withoutWrapper(['Riser/X2D/a.stl', 'Riser/CAD/b.step'], new Set(['X2D', 'CAD'])), ['X2D/a.stl', 'CAD/b.step']);
  assert.deepStrictEqual(zipper.withoutWrapper(['X2D/a.stl', 'X2D/b.stl'], new Set(['X2D'])), ['X2D/a.stl', 'X2D/b.stl']);
  assert.deepStrictEqual(zipper.withoutWrapper(['a.stl', 'Riser/b.stl'], new Set()), ['a.stl', 'Riser/b.stl'], 'files at the top: kept as they are');

  // --- Unpacking ---
  const details = {
    site: 'makerworld',
    files: [
      { name: 'Drawer v4.stl', folder: 'BLV for X2D/', size: 6 },
      { name: 'Drawer v4.stl', folder: 'BLV for P2S/', size: 7 },
      { name: 'Mounts.step', folder: 'CAD/', size: 5 },
      { name: 'Loose.stl', folder: null, size: 4 }
    ]
  };
  fs.writeFileSync(path.join(target, 'Riser.3mf'), '3mf');
  // A file already there with the same size stays; another of that name gets a number.
  fs.mkdirSync(path.join(target, 'BLV for P2S'));
  fs.writeFileSync(path.join(target, 'BLV for P2S', 'Drawer v4.stl'), 'drawer7');
  fs.mkdirSync(path.join(target, 'CAD'));
  fs.writeFileSync(path.join(target, 'CAD', 'Mounts.step'), 'older mounts');
  const zipPath = path.join(target, 'BLV Riser.zip');
  fs.writeFileSync(
    zipPath,
    zipSync({
      'BLV Riser/BLV for X2D/Drawer v4.stl': strToU8('drawer'),
      'BLV Riser/BLV for P2S/Drawer v4.stl': strToU8('drawer7'),
      'BLV Riser/CAD/Mounts.step': strToU8('mount'),
      'BLV Riser/Loose.stl': strToU8('lose'),
      'BLV Riser/.DS_Store': strToU8('x'),
      '__MACOSX/BLV Riser/._Loose.stl': strToU8('x')
    })
  );
  const placed = await zipper.unpackZip(target, zipPath, { details });
  const rel = (p) => p.split(path.sep).join('/');
  assert.deepStrictEqual(
    placed.map(rel).sort(),
    ['BLV for P2S/Drawer v4.stl', 'BLV for X2D/Drawer v4.stl', 'CAD/Mounts (2).step', 'Loose.stl'].sort(),
    "MakerWorld's folders kept, the wrapper folder dropped, nothing replaced"
  );
  assert.ok(!fs.existsSync(zipPath), 'the zip is removed');
  assert.strictEqual(fs.readFileSync(path.join(target, 'BLV for X2D', 'Drawer v4.stl'), 'utf8'), 'drawer');
  assert.strictEqual(fs.readFileSync(path.join(target, 'CAD', 'Mounts.step'), 'utf8'), 'older mounts', 'a file of that name is not replaced');
  assert.ok(!fs.existsSync(path.join(target, '.DS_Store')) && !fs.existsSync(path.join(target, '__MACOSX')));
  assert.deepStrictEqual(
    fs.readdirSync(target).filter((n) => n.endsWith('.part')),
    [],
    'no temporary files left'
  );

  // --- Matching to MakerWorld's list: by folder and name, else by name and size ---
  const matches = zipper.matchSiteFiles(target, placed, details);
  assert.deepStrictEqual(
    matches.map((m) => [rel(m.rel), m.id]).sort(),
    [
      ['BLV for P2S/Drawer v4.stl', 'mwfile:BLV for P2S/Drawer v4.stl'],
      ['BLV for X2D/Drawer v4.stl', 'mwfile:BLV for X2D/Drawer v4.stl'],
      ['CAD/Mounts (2).step', 'mwfile:CAD/Mounts.step'],
      ['Loose.stl', 'mwfile:Loose.stl']
    ].sort()
  );
  // A file added on its own, in no folder: by name and size.
  fs.writeFileSync(path.join(target, 'Drawer v4.stl'), 'drawer7');
  assert.deepStrictEqual(zipper.matchSiteFiles(target, ['Drawer v4.stl'], details), [{ rel: 'Drawer v4.stl', id: 'mwfile:BLV for P2S/Drawer v4.stl' }]);
  // Not in MakerWorld's list, or another size: no match.
  fs.writeFileSync(path.join(target, 'Mine.stl'), 'x');
  assert.deepStrictEqual(zipper.matchSiteFiles(target, ['Mine.stl', 'Riser.3mf'], details), []);

  // Printables' and Thingiverse's zips: files/ into the model's folder, pictures and documents into theirs.
  assert.strictEqual(zipper.siteZipPath('files/Clip.stl'), 'Clip.stl');
  assert.strictEqual(zipper.siteZipPath('images/photo.jpg'), 'image/photo.jpg');
  assert.strictEqual(zipper.siteZipPath('LICENSE.txt'), 'document/LICENSE.txt');
  assert.strictEqual(zipper.siteZipPath('parts/Clip.stl'), 'parts/Clip.stl', 'other folders are kept');
  const printables = path.join(tmp, 'Clip');
  fs.mkdirSync(printables);
  const printablesZip = path.join(printables, 'clip-model_files.zip');
  fs.writeFileSync(
    printablesZip,
    zipSync({
      'clip-model/files/Clip.stl': strToU8('solid clip'),
      'clip-model/images/clip.png': strToU8('png'),
      'clip-model/LICENSE.txt': strToU8('CC0'),
      'clip-model/README.txt': strToU8('readme')
    })
  );
  const printablesDetails = { files: [{ id: '4085058', name: 'Clip.stl', folder: null, size: 10 }] };
  const unpackedPrintables = await zipper.unpackZip(printables, printablesZip, { details: printablesDetails, site: 'printables' });
  assert.deepStrictEqual(unpackedPrintables.map(rel).sort(), ['Clip.stl', 'document/LICENSE.txt', 'document/README.txt', 'image/clip.png']);
  assert.deepStrictEqual(zipper.matchSiteFiles(printables, unpackedPrintables, printablesDetails, 'printables'), [{ rel: 'Clip.stl', id: 'file:4085058' }]);

  // A broken zip is refused and kept for another try.
  const broken = path.join(target, 'broken.zip');
  fs.writeFileSync(broken, 'not a zip');
  await assert.rejects(zipper.unpackZip(target, broken, { details }));
  assert.ok(fs.existsSync(broken));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('makerworld-zip tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
