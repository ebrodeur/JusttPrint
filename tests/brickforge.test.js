'use strict';

// LEGO sets from BrickForge: set numbers, where a set's files go (src/core/brickforge.js), and the
// conversion requests and unpacking (src/server/brickforge.js), without the network.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync } = require('fflate');
const core = require('../src/core/brickforge');
const server = require('../src/server/brickforge');

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

const { folderParts } = require('../src/core/name-format');
const folderPartsOf = (details) => folderParts('[{Site}] {Designer} [{Site Id}] {Title}', details);

async function main() {
  // Set numbers and set pages.
  assert.strictEqual(core.parseSetRef('10281'), '10281-1');
  assert.strictEqual(core.parseSetRef(' 71008-14 '), '71008-14');
  assert.strictEqual(core.parseSetRef('https://rebrickable.com/sets/10281-1/bonsai-tree/'), '10281-1');
  assert.strictEqual(core.parseSetRef('brickset.com/sets/75192-1/Millennium-Falcon'), '75192-1');
  assert.strictEqual(core.parseSetRef('https://www.lego.com/en-us/product/bonsai-tree-10281'), '10281-1');
  assert.strictEqual(core.parseSetRef('https://brickforge.xyz/#set=30695-1'), '30695-1');
  assert.strictEqual(core.parseSetRef('https://brickforge.xyz/brickforge-parts?set=43292'), '43292-1');
  assert.strictEqual(core.parseSetRef('https://www.printables.com/model/3161'), null);
  assert.strictEqual(core.parseSetRef('12'), null);
  assert.strictEqual(core.parseSetRef('hello'), null);
  assert.deepStrictEqual(core.findSets('10281\nhttps://rebrickable.com/sets/10281-1/x/ 75192-1'), ['10281-1', '75192-1']);

  // Add Links: a line that is only a set number, or a set page anywhere; not a number among words.
  assert.deepStrictEqual(
    core.findSetLines('10281\nBenchy 2024 remix\nsee https://rebrickable.com/sets/75192-1/falcon/.\nhttps://www.printables.com/model/3161'),
    {
      sets: ['10281-1', '75192-1'],
      raws: ['https://rebrickable.com/sets/75192-1/falcon/.']
    }
  );

  // Custom models (MOCs): the files BrickForge reads, and their names.
  assert.ok(core.isMocFile('Castle.io') && core.isMocFile('x.LDR') && !core.isMocFile('x.stl') && !core.isMocFile('x.mpd'));
  assert.strictEqual(core.mocName('My_Castle v2.io'), 'My Castle v2');
  assert.strictEqual(core.mocName('Tower'), 'Tower');
  assert.strictEqual(core.mocName('.io'), 'Custom model');
  assert.strictEqual(core.SOURCES.converter.mocUrl('My Castle'), 'https://brickforge.xyz/#moc=My%20Castle');
  assert.deepStrictEqual(folderPartsOf(core.mocFolderDetails({ source: 'parts', name: 'My Castle' })), ['[BrickForge Parts] My Castle']);
  assert.match(
    core.describeMoc({ source: 'converter', name: 'Tower', fileName: 'Tower.io', format: 'bambu', converted: { done: 2, total: 2 } }),
    /Bambu Studio and for Orca/
  );

  // The source link a set's files keep.
  assert.strictEqual(core.SOURCES.converter.url('10281-1'), 'https://brickforge.xyz/#set=10281-1');
  assert.deepStrictEqual(core.parseSourceUrl('https://brickforge.xyz/brickforge-parts#set=43292-1'), { source: 'parts', set: '43292-1' });
  assert.deepStrictEqual(core.parseSourceUrl('https://brickforge.xyz/#set=10281-1'), { source: 'converter', set: '10281-1' });
  assert.strictEqual(core.parseSourceUrl('https://brickforge.xyz/#set=x'), null);
  assert.strictEqual(core.formatFor('parts', 'orca'), 'bambu');
  assert.strictEqual(core.formatFor('converter', 'orca'), 'orca');
  assert.deepStrictEqual(core.folderDetails({ source: 'parts', set: '43292-1', name: 'Pua' }).site, 'brickforge-parts');

  assert.deepStrictEqual(
    folderParts('[{Site}] {Designer} [{Site Id}] {Title}', core.folderDetails({ source: 'converter', set: '10281-1', name: 'Bonsai Tree' })),
    ['[BrickForge] LEGO [10281-1] Bonsai Tree']
  );

  // Where the files go: 3MF projects are the model, STL files stay in the ZIP, the rest to other/.
  const withProjects = core.planFiles([
    'parts_painted_5520_Bright_Pink.3mf',
    'parts_colored_bambu_02.3mf',
    'parts_colored_bambu_01.3mf',
    'parts_list_43292-1.xlsx',
    'White/3005_Brick_1_x_1_1.stl'
  ]);
  assert.deepStrictEqual(withProjects.models, ['parts_colored_bambu_01.3mf', 'parts_colored_bambu_02.3mf', 'parts_painted_5520_Bright_Pink.3mf']);
  assert.strictEqual(withProjects.main, 'parts_colored_bambu_01.3mf');
  assert.deepStrictEqual(withProjects.other, ['parts_list_43292-1.xlsx']);
  assert.strictEqual(withProjects.keepZip, true);
  const stlOnly = core.planFiles(['White/3005_Brick_1_x_1_2.stl', 'Blue/3001_Brick_2_x_4_1.stl', 'parts_list_1-1.xlsx']);
  assert.deepStrictEqual(stlOnly.models, ['Blue/3001_Brick_2_x_4_1.stl', 'White/3005_Brick_1_x_1_2.stl']);
  assert.strictEqual(stlOnly.main, null);
  assert.strictEqual(stlOnly.keepZip, false);
  assert.strictEqual(core.planFiles(['a.3mf', 'b.xlsx']).keepZip, false);

  assert.match(core.progressText({ status: 'QUEUED', queue: { position: 3, estimated_wait_seconds: { low: 60, high: 170 } } }), /number 3, about 3 min/);
  assert.match(core.progressText({ status: 'RUNNING', progress: { completed_parts: 4, total_parts: 27 } }), /4 of 27/);
  assert.match(
    core.describeSet({ source: 'converter', set: '30695-1', name: 'Castle', parts: 52, format: 'bambu', converted: { done: 26, total: 27 } }),
    /26 of 27 part types/
  );

  // The Parts Library's answer.
  const coverage = server.partsCoverage({
    listed_complete: false,
    build_total_unique: 27,
    build_available_unique: 21,
    build_missing_numbers: ['19121', '27448'],
    ready_downloads: {},
    minifigures: [{ number: 'fig-1' }],
    sticker_numbers: []
  });
  assert.deepStrictEqual(
    { available: coverage.available, total: coverage.total, missing: coverage.missing, ready: coverage.ready, minifigures: coverage.minifigures },
    { available: 21, total: 27, missing: ['19121', '27448'], ready: [], minifigures: 1 }
  );
  const done = server.partsCoverage({
    listed_complete: true,
    total_unique: 167,
    ready_downloads: { bambu: '/brickforge-parts/ready/43292-1/bambu', stl: '/x' }
  });
  assert.deepStrictEqual([done.available, done.ready], [167, ['bambu', 'none']]);

  // A conversion: asked for, waited on (BrickForge's pace), then the download's address.
  server.setPollScale(0);
  const calls = [];
  const answers = [
    json(202, { task_id: 'T1', subscriber_token: 'secret', status: 'QUEUED', queue: { position: 2 } }),
    json(200, { status: 'RUNNING', progress: { completed_parts: 3, total_parts: 27 } }, { 'retry-after': '2' }),
    json(200, { status: 'PACKAGING', progress: { completed_parts: 26, total_parts: 27 } }),
    json(200, { status: 'SUCCESS', progress: { completed_parts: 26, total_parts: 27 } }),
    json(200, { artifact_id: 'A 1', grant: 'g/2', expires_in_seconds: 7200 })
  ];
  const fakeFetch = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', auth: (options.headers || {}).authorization || null, body: options.body || null });
    return answers.shift();
  };
  const statuses = [];
  const ready = await server.filesReady({ source: 'converter', set: '30695-1', format: 'bambu' }, { fetchImpl: fakeFetch, onStatus: (t) => statuses.push(t) });
  assert.strictEqual(ready.url, 'https://brickforge.xyz/api/v2/artifacts/A%201/download?grant=g%2F2');
  assert.deepStrictEqual(ready.converted, { done: 26, total: 27 });
  assert.strictEqual(calls[0].url, 'https://brickforge.xyz/api/v2/conversions/sets');
  assert.deepStrictEqual(JSON.parse(calls[0].body), { set_number: '30695-1', resolution: 'standard', three_mf_format: 'bambu' });
  assert.ok(calls.slice(1).every((c) => c.auth === 'Bearer secret'));
  assert.strictEqual(calls[4].method, 'POST');
  assert.ok(statuses.some((t) => /number 2/.test(t)) && statuses.some((t) => /3 of 27/.test(t)));

  // A failure says BrickForge's words.
  answers.push(json(202, { task_id: 'T2', subscriber_token: 's', status: 'QUEUED' }), json(200, { status: 'FAILURE', error: { message: 'Set too large' } }));
  await assert.rejects(server.filesReady({ source: 'parts', set: '1-1', format: 'none' }, { fetchImpl: fakeFetch }), /Set too large/);
  assert.strictEqual(calls[5].url, 'https://brickforge.xyz/api/v2/conversions/brickforge-parts-sets');

  // A Parts Library set that is ready is not asked for again.
  const direct = await server.filesReady({ source: 'parts', set: '43292-1', format: 'bambu', coverage: done }, { fetchImpl: fakeFetch });
  assert.strictEqual(direct.url, 'https://brickforge.xyz/brickforge-parts/ready/43292-1/bambu');
  assert.strictEqual(calls.length, 7);

  // Stop while waiting in BrickForge's queue: the wait ends at once.
  const stopper = new AbortController();
  let polls = 0;
  const queued = async () => {
    polls++;
    return json(200, { task_id: 'T3', subscriber_token: 's', status: 'QUEUED', queue: { position: 9 } });
  };
  const job = {};
  await assert.rejects(
    server.filesReady(
      { source: 'converter', set: '1-1', format: 'bambu' },
      { fetchImpl: queued, signal: stopper.signal, job, onStatus: () => polls >= 3 && stopper.abort() }
    ),
    (error) => error.code === 'STOPPED'
  );
  assert.strictEqual(typeof job.cancel, 'function');

  // A custom model: its parts list goes up as a file; the converter is not told a format.
  const mocCalls = [];
  const mocAnswers = [
    json(202, { task_id: 'M1', subscriber_token: 't', status: 'SUCCESS', progress: { completed_parts: 2, total_parts: 2 } }),
    json(200, { artifact_id: 'B', grant: 'c' })
  ];
  const mocFetch = async (url, options = {}) => {
    mocCalls.push({ url, headers: options.headers, body: options.body });
    return mocAnswers.shift();
  };
  const mocReady = await server.filesReady(
    { source: 'converter', moc: { fileName: 'Tower.ldr', data: Buffer.from('1 15 0 0 0 1 0 0 0 1 0 0 0 1 3005.dat') }, format: 'orca' },
    { fetchImpl: mocFetch }
  );
  assert.strictEqual(mocCalls[0].url, 'https://brickforge.xyz/api/v2/conversions/mocs');
  assert.match(mocCalls[0].headers['content-type'], /^multipart\/form-data; boundary=/);
  const sent = mocCalls[0].body.toString();
  assert.ok(sent.includes('filename="Tower.ldr"') && sent.includes('3005.dat') && sent.includes('name="resolution"') && !sent.includes('three_mf_format'));
  assert.deepStrictEqual(mocReady.converted, { done: 2, total: 2 });

  assert.strictEqual(server.pollDelay(new Headers({ 'retry-after': '9' }), {}), 0);
  server.setPollScale(1);
  assert.strictEqual(server.pollDelay(new Headers({ 'retry-after': '9' }), {}), 9000);
  assert.strictEqual(server.pollDelay(new Headers(), { poll_after_seconds: 0 }), 5000);
  assert.strictEqual(server.pollDelay(new Headers(), { poll_after_seconds: 0.2 }), 2000);
  assert.strictEqual(
    server.zipNameOf(new Headers({ 'content-disposition': 'attachment; filename=43292-1-Pua-Bambu.zip' }), '43292-1 Pua.zip'),
    '43292-1-Pua-Bambu.zip'
  );
  assert.strictEqual(server.zipNameOf(new Headers(), '1-1 X.zip'), '1-1 X.zip');

  // Unpacking: 3MF projects into the folder, the parts list into other/, the ZIP kept for its STLs.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-brickforge-'));
  try {
    const zipBytes = zipSync({
      'parts_colored_bambu_01.3mf': Buffer.from('one'),
      'parts_colored_bambu_02.3mf': Buffer.from('two'),
      'parts_list_1-1.xlsx': Buffer.from('list'),
      'White/3005_Brick_1_x_1_1.stl': Buffer.from('solid'),
      '../escape.3mf': Buffer.from('no')
    });
    const zipPath = path.join(dir, '.download.part');
    fs.writeFileSync(zipPath, zipBytes);
    const placed = await server.unpackSet(dir, zipPath, '1-1-Set.zip');
    assert.deepStrictEqual(placed.models, ['parts_colored_bambu_01.3mf', 'parts_colored_bambu_02.3mf']);
    assert.strictEqual(placed.main, 'parts_colored_bambu_01.3mf');
    assert.deepStrictEqual(placed.other, [path.join('other', 'parts_list_1-1.xlsx')]);
    assert.strictEqual(placed.zip, path.join('other', '1-1-Set.zip'));
    assert.ok(!fs.existsSync(zipPath) && !fs.existsSync(path.join(dir, 'White')) && !fs.existsSync(path.join(path.dirname(dir), 'escape.3mf')));
    // Downloaded again: nothing doubles.
    fs.writeFileSync(zipPath, zipBytes);
    const again = await server.unpackSet(dir, zipPath, '1-1-Set.zip');
    assert.deepStrictEqual(again.models, placed.models);
    assert.strictEqual(again.zip, placed.zip);
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'other')).sort(), ['1-1-Set.zip', 'parts_list_1-1.xlsx']);

    // STL files only: unpacked with their color folders, the ZIP removed.
    const stlDir = path.join(dir, 'stl');
    fs.mkdirSync(stlDir);
    const stlZip = path.join(stlDir, '.d.part');
    fs.writeFileSync(stlZip, zipSync({ 'White/3005_1.stl': Buffer.from('a'), 'Blue/3001_1.stl': Buffer.from('b'), 'parts_list.xlsx': Buffer.from('c') }));
    const stl = await server.unpackSet(stlDir, stlZip, 'x.zip');
    assert.deepStrictEqual(stl.models.sort(), [path.join('Blue', '3001_1.stl'), path.join('White', '3005_1.stl')]);
    assert.strictEqual(stl.zip, null);
    assert.ok(!fs.existsSync(stlZip));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('brickforge tests passed');
}

main().catch((error) => {
  console.error('FAIL brickforge:', error);
  process.exit(1);
});
