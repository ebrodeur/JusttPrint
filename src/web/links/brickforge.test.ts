import { describe, expect, it } from 'vitest';
import { formatsFor, isMocFile, mocName, partsLibraryLine } from './brickforge';

describe('Add LEGO Set', () => {
  it('offers Orca only for the converter', () => {
    expect(formatsFor('converter').map((f) => f.id)).toEqual(['bambu', 'orca', 'none']);
    expect(formatsFor('parts').map((f) => f.id)).toEqual(['bambu', 'none']);
  });

  it('says what the Parts Library has of a set', () => {
    const base = { missing: [], ready: [], minifigures: 0, stickers: 0 };
    expect(partsLibraryLine(null)).toMatch(/could not say/);
    expect(partsLibraryLine({ ...base, available: 0, total: 27, complete: false })).toMatch(/none of this set/);
    expect(partsLibraryLine({ ...base, available: 21, total: 27, complete: false, minifigures: 1 })).toBe(
      "Has 21 of the set's 27 part types; the rest are left out. Not included: minifigures."
    );
    expect(partsLibraryLine({ ...base, available: 167, total: 167, complete: true, ready: ['bambu', 'none'] })).toBe(
      'Has the whole set (167 part types), ready to download at once.'
    );
  });

  it('takes the parts list files BrickForge reads, and names the model after the file', () => {
    expect(isMocFile('Castle.IO') && isMocFile('tower.ldr') && !isMocFile('tower.stl')).toBe(true);
    expect(mocName('My_Castle v2.io')).toBe('My Castle v2');
    expect(mocName('.io')).toBe('Custom model');
    expect(formatsFor('converter', 'moc').map((f) => f.id)).toEqual(['bambu']);
    expect(formatsFor('parts', 'moc').map((f) => f.id)).toEqual(['bambu', 'none']);
  });
});
