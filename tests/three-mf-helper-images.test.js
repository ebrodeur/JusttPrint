'use strict';

// The slicer's helper images inside a 3MF (src/core/three-mf-helper-images.js): never a picture
// of the model, and the copies earlier versions stored come out by their bytes.

const assert = require('assert');
const { zipSync } = require('fflate');
const helpers = require('../src/core/three-mf-helper-images');

const bytes = (text) => Buffer.from(text);
const dataUrl = (buffer) => `data:image/png;base64,${buffer.toString('base64')}`;

function main() {
  assert.ok(helpers.isHelperImage('Metadata/pick_1.png'));
  assert.ok(helpers.isHelperImage('Metadata/top_12.png'));
  assert.ok(helpers.isHelperImage('Metadata\\plate_no_light_2.png'));
  assert.ok(!helpers.isHelperImage('Metadata/plate_1.png'));
  assert.ok(!helpers.isHelperImage('Metadata/plate_1_small.png'));
  assert.ok(!helpers.isHelperImage('Auxiliaries/Model Pictures/top_1.png'));
  assert.ok(!helpers.isHelperImage('Metadata/pick_1.jpg'));

  const pick = bytes('pick image');
  const top = bytes('top image');
  const plate = bytes('plate image');
  const archive = Buffer.from(
    zipSync({ 'Metadata/pick_1.png': pick, 'Metadata/top_1.png': top, 'Metadata/plate_1.png': plate, '3D/3dmodel.model': bytes('<model/>') })
  );
  const hashes = helpers.helperImageHashes(archive);
  assert.strictEqual(hashes.size, 2);
  assert.strictEqual(helpers.helperImageHashes(Buffer.from('not a zip')).size, 0);

  const photo = 'data:image/webp;base64,' + bytes('site photo').toString('base64');
  const stored = [dataUrl(pick), photo, dataUrl(plate), dataUrl(top)];
  assert.deepStrictEqual(helpers.withoutHelperPictures(stored, hashes), [photo, dataUrl(plate)]);
  assert.deepStrictEqual(helpers.withoutHelperPictures(stored, new Set()), stored);
  assert.strictEqual(helpers.dataUrlHash('3d.png'), null);

  console.log('three-mf-helper-images tests passed');
}

main();
