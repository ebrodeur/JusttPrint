import { describe, expect, it } from 'vitest';
import {
  checkLine,
  formatDuration,
  formatGrams,
  gcodeSummary,
  linkParts,
  mainProfileChoice,
  makerWorldUrl,
  missingNames,
  shownProfiles,
  siteModelUrl,
  uploadEach,
  type MakerWorldProfile
} from './makerworld';

describe('MakerWorld in the details panel', () => {
  it('lets you pick which chosen profile is shown as the model, MakerWorld default first', () => {
    const profiles = ['default', 'v4', 'old'].map((id) => ({ id }) as MakerWorldProfile);
    const pick = (chosen: string[], wanted: string, downloads: { profileId: string; filePath: string; fileName: string }[] = []) => {
      const { choices, mainId } = mainProfileChoice(profiles, chosen, downloads, wanted);
      return [choices.map((p) => p.id), mainId];
    };
    expect(pick(['default', 'v4', 'old'], 'default')).toEqual([['default', 'v4', 'old'], 'default']);
    expect(pick(['default', 'v4', 'old'], 'v4')).toEqual([['default', 'v4', 'old'], 'v4']);
    // The default is not chosen: the first chosen one.
    expect(pick(['v4', 'old'], 'default')).toEqual([['v4', 'old'], 'v4']);
    // One profile: nothing to pick.
    expect(pick(['old'], 'default')).toEqual([[], 'old']);
    // An earlier download keeps its main file.
    expect(pick(['v4', 'old'], 'v4', [{ profileId: 'default', filePath: '/l/a.3mf', fileName: 'a.3mf' }])).toEqual([[], 'v4']);
  });

  it('says how many of the files the site lists are in the library', () => {
    const files = (have: number, total: number, missing: string[] = [], printerSkipped = 0) => ({
      folders: ['/lib/Stand'],
      files: { total, have, printerSkipped, missing: missing.map((name) => ({ id: null, name, folder: null, size: null })) }
    });
    expect(checkLine(files(35, 35))).toBe('All 35 files are in the library.');
    expect(checkLine(files(1, 1))).toBe('The file is in the library.');
    expect(checkLine(files(33, 35, ['a.pdf', 'b.stl'], 1))).toBe(
      '33 of 35 files are in the library. Not downloaded: a.pdf, b.stl. 1 G-code or SLA file is not counted.'
    );
    expect(checkLine(files(0, 86, ['x.stl']), 'model files')).toBe('0 of 86 model files are in the library. Not downloaded: x.stl.');
    expect(checkLine(files(0, 0))).toBe('The site lists no files.');
    expect(missingNames(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => ({ name, folder: 'X/' })))).toBe('X/a, X/b, X/c, X/d, X/e and 2 more');
  });

  it('offers only the downloaded print profiles once there are some', () => {
    const profiles = ['1', '2', '3'].map((id) => ({ id }) as MakerWorldProfile);
    const ids = (rows: { profile: MakerWorldProfile; index: number }[]) => rows.map((row) => `${row.index + 1}:${row.profile.id}`);
    expect(ids(shownProfiles(profiles, []))).toEqual(['1:1', '2:2', '3:3']);
    expect(ids(shownProfiles(profiles, [{ profileId: '3', filePath: '/l/c.3mf', fileName: 'c.3mf' }]))).toEqual(['3:3']);
  });

  it('finds the MakerWorld link of a model', () => {
    expect(makerWorldUrl({ filePath: 'url::https://makerworld.com/en/models/3006565' })).toBe('https://makerworld.com/en/models/3006565');
    expect(makerWorldUrl({ filePath: '/library/legs.stl', source: 'makerworld.com/models/1-x' })).toBe('https://makerworld.com/models/1-x');
    expect(makerWorldUrl({ filePath: '/library/legs.stl', source: 'https://www.printables.com/model/1' })).toBeNull();
    expect(makerWorldUrl({ filePath: '/library/legs.stl', source: 'https://makerworld.com.evil.example/models/1' })).toBeNull();
    expect(makerWorldUrl(null)).toBeNull();
  });

  it('finds Printables and Thingiverse links too', () => {
    expect(siteModelUrl({ filePath: 'url::https://www.printables.com/model/1839122' })).toEqual({
      site: 'printables',
      url: 'https://www.printables.com/model/1839122'
    });
    expect(siteModelUrl({ filePath: '/l/bear.stl', source: 'https://www.thingiverse.com/thing:7418273' })).toEqual({
      site: 'thingiverse',
      url: 'https://www.thingiverse.com/thing:7418273'
    });
    expect(siteModelUrl({ filePath: '/l/x.stl', source: 'https://thangs.com/m/1' })).toBeNull();
  });

  it('formats print time and weight', () => {
    expect(formatDuration(326981)).toBe('90 h 50 min');
    expect(formatDuration(2700)).toBe('45 min');
    expect(formatDuration(7200)).toBe('2 h');
    expect(formatDuration(null)).toBe('—');
    expect(formatGrams(1918)).toBe((1918).toLocaleString() + ' g');
    expect(formatGrams(null)).toBe('—');
  });

  it('shows only http(s) addresses as links', () => {
    expect(linkParts('See https://youtu.be/abc. Or javascript:alert(1)')).toEqual([
      { text: 'See ' },
      { text: 'https://youtu.be/abc', href: 'https://youtu.be/abc' },
      { text: '. Or javascript:alert(1)' }
    ]);
  });

  it('sums up what a Printables G-code file was sliced for', () => {
    expect(gcodeSummary({ printer: 'Prusa MK4S', material: 'PLA', seconds: 7200, grams: 11, layerHeight: 0.2, nozzle: 0.4 })).toBe(
      `Prusa MK4S · PLA · 0.2 mm layers · 0.4 mm nozzle · about ${formatDuration(7200)} · 11 g`
    );
    expect(gcodeSummary({ printer: null, material: 'PETG', seconds: null, grams: null, layerHeight: null, nozzle: null })).toBe('PETG');
    expect(gcodeSummary({ printer: null, material: null, seconds: null, grams: null, layerHeight: null, nozzle: null })).toBe('');
  });
});

describe('Adding files downloaded in the browser', () => {
  it('keeps going past a file the library refuses, so the rest still become one model', async () => {
    const tried: string[] = [];
    const upload = async (name: string) => {
      tried.push(name);
      if (name.endsWith('.txt')) throw new Error(`${name}: pictures, videos and documents go into a model's folder`);
      return { fileName: name };
    };
    const { added, skipped } = await uploadEach(['a.3mf', 'README.txt', 'b.stl'], upload, (name) => name);
    expect(tried).toEqual(['a.3mf', 'README.txt', 'b.stl']);
    expect(added).toEqual(['a.3mf', 'b.stl']);
    expect(skipped).toEqual([{ name: 'README.txt', reason: "README.txt: pictures, videos and documents go into a model's folder" }]);
  });

  it('adds nothing when every file is refused', async () => {
    const { added, skipped } = await uploadEach(
      ['notes.txt'],
      async () => Promise.reject(new Error('refused')),
      (name) => name
    );
    expect(added).toEqual([]);
    expect(skipped).toEqual([{ name: 'notes.txt', reason: 'refused' }]);
  });
});
