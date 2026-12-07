#!/usr/bin/env node
'use strict';

const assert = require('assert');
const { cleanFormat, folderParts, tokenList, unknownTokens, SAMPLE_DETAILS, DEFAULT_FOLDER_FORMAT } = require('../src/core/name-format');
const { settingsFromEnv } = require('../src/core/env-settings');

function test(name, fn) {
  try {
    fn();
    console.log('ok ' + name);
  } catch (err) {
    console.error('FAIL ' + name + ':', err.message);
    process.exitCode = 1;
  }
}

const printables = {
  site: 'printables',
  id: '3161',
  title: 'Benchy Tugboat',
  titleEnglish: null,
  designer: { name: 'John Doe', handle: 'jdoe', url: null },
  license: 'CC BY'
};
const date = new Date(2026, 11, 6);

test('the Radarr-like format fills in site, designer, number and title', () => {
  assert.deepStrictEqual(folderParts('[{Site}] {Designer} [{Site Id}] {Title}', printables, { date }), ['[Printables] jdoe [3161] Benchy Tugboat']);
  assert.deepStrictEqual(folderParts('{site} - {Designer Name} - {Import Date} - {License}', printables, { date }), [
    'printables - John Doe - 2026-12-06 - CC BY'
  ]);
});

test('an empty or broken format is the long-standing {Title}', () => {
  assert.strictEqual(DEFAULT_FOLDER_FORMAT, '{Title}');
  assert.deepStrictEqual(folderParts('', printables), ['Benchy Tugboat']);
  assert.deepStrictEqual(folderParts('{Nope}', printables), ['Benchy Tugboat']);
});

test('the English title comes first; Original Title keeps the site title', () => {
  const mw = { site: 'makerworld', id: '7', title: '高达', titleEnglish: 'Gundam', designer: { name: '狼', handle: 'wolf' } };
  assert.deepStrictEqual(folderParts('{Title} ({Original Title})', mw), ['Gundam (高达)']);
});

test('a token without a value goes, with its brackets and separators', () => {
  const noDesigner = { ...printables, designer: { name: null, handle: null } };
  assert.deepStrictEqual(folderParts('[{Site}] {Designer} [{Site Id}] {Title}', { ...noDesigner, id: '' }), ['[Printables] Benchy Tugboat']);
  assert.deepStrictEqual(folderParts('{Site} - {Designer} - {Title}', noDesigner), ['Printables - Benchy Tugboat']);
  assert.deepStrictEqual(folderParts('{Designer} - {Title}', noDesigner), ['Benchy Tugboat']);
});

test('values cannot make paths, and nothing left is the site and number', () => {
  const sneaky = { ...printables, title: '../../etc/passwd', designer: { handle: 'a/b' } };
  const [name] = folderParts('{Designer} {Title}', sneaky);
  assert.ok(!name.includes('/') && !name.startsWith('.'), name);
  assert.deepStrictEqual(folderParts('{License}', { ...printables, license: null }), ['Printables 3161']);
});

test('a "/" makes nested folders', () => {
  assert.deepStrictEqual(folderParts('{Site}/{Designer}/[{Site Id}] {Title}', printables), ['Printables', 'jdoe', '[3161] Benchy Tugboat']);
});

test('long titles are cut at a word, keeping the prefix', () => {
  const [name] = folderParts('[{Site}] {Designer} [{Site Id}] {Title}', { ...printables, title: 'word '.repeat(60) });
  assert.ok(name.startsWith('[Printables] jdoe [3161] word') && name.length <= 150, name);
});

test('cleanFormat checks tokens and folder names', () => {
  assert.strictEqual(cleanFormat('  '), '');
  assert.strictEqual(cleanFormat(' {Site}\\{Title} '), '{Site}/{Title}');
  assert.throws(() => cleanFormat('{Site} {Bogus}'), /unknown token \{Bogus\}/);
  assert.throws(() => cleanFormat('plain words'), /at least one token/);
  assert.throws(() => cleanFormat('{Site}//{Title}'), /empty/);
  assert.throws(() => cleanFormat('../{Title}'), /empty or "\."/);
  assert.deepStrictEqual(unknownTokens('{Title} {X} {X}'), ['X']);
});

test('the token list and the sample serve the settings preview', () => {
  assert.ok(tokenList().some((t) => t.token === '{Site Id}' && t.description));
  assert.deepStrictEqual(folderParts('[{Site}] {Designer} [{Site Id}] {Title}', SAMPLE_DETAILS), [
    '[Printables] CreativeTools [3161] 3DBenchy - The jolly 3D printing torture-test'
  ]);
});

test('JUSTTPRINT_FOLDER_FORMAT and JUSTTPRINT_KEEP_SITE_FILE_NAMES are checked settings', () => {
  const ctx = { fileTypeIds: [] };
  const ok = settingsFromEnv({ JUSTTPRINT_FOLDER_FORMAT: '[{Site}] {Designer} [{Site Id}] {Title}', JUSTTPRINT_KEEP_SITE_FILE_NAMES: 'true' }, ctx);
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(Object.fromEntries(ok.settings.map((s) => [s.key, s.value])), {
    modelFolderFormat: '[{Site}] {Designer} [{Site Id}] {Title}',
    keepSiteFileNames: '1'
  });
  const bad = settingsFromEnv({ JUSTTPRINT_FOLDER_FORMAT: '{Studio}' }, ctx);
  assert.match(bad.errors[0], /JUSTTPRINT_FOLDER_FORMAT: unknown token \{Studio\}/);
});
