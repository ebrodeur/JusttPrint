import { describe, expect, it } from 'vitest';
import { countsLine, libraryCheckLine, type CheckedModel } from './DownloadCheckDialog';

const model = (over: Partial<CheckedModel>): CheckedModel => ({
  key: 'printables:1',
  site: 'printables',
  title: 'Stand',
  url: 'https://www.printables.com/model/1',
  mainFile: '/lib/Stand/a.stl',
  folder: '/lib/Stand',
  files: { total: 35, have: 33, missing: [], printerSkipped: 0 },
  profiles: null,
  error: null,
  ...over
});

describe('Check Downloads', () => {
  it('sums up the library', () => {
    expect(libraryCheckLine({ checked: 0, complete: 0, models: [] })).toBe('No models downloaded from MakerWorld, Printables or Thingiverse yet.');
    expect(libraryCheckLine({ checked: 5, complete: 5, models: [] })).toBe('All 5 downloaded models have every file their site lists.');
    expect(libraryCheckLine({ checked: 5, complete: 3, models: [model({}), model({ key: 'x', error: 'Thingiverse did not answer' })] })).toBe(
      'Checked 5 downloaded models: 3 complete, 1 missing files, 1 not checked.'
    );
  });

  it('counts files and print profiles', () => {
    expect(countsLine(model({}))).toBe('Files: 33 of 35');
    expect(
      countsLine(model({ site: 'makerworld', files: { total: 86, have: 0, missing: [], printerSkipped: 0 }, profiles: { total: 22, have: 21, missing: [] } }))
    ).toBe('Model files: 0 of 86 · Print profiles: 21 of 22');
  });
});
