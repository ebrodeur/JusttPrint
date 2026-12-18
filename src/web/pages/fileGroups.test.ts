import { describe, expect, it } from 'vitest';
import { filterGroups, folderInside, groupModelFiles, type ListedFile } from './fileGroups';
import { siteStatusLine, withSiteNotes } from './ModelFiles';
import type { MakerWorldDetails, SiteDetailsResult } from '../makerworld/makerworld';

const file = (filePath: string): ListedFile => ({ filePath, fileName: filePath.split('/').pop() || null, size: 1, image: null });
const names = (groups: ReturnType<typeof groupModelFiles>) =>
  groups.map((g) => `${g.title}: ${[...g.files.map((f) => f.fileName), ...g.missing.map((m) => `(${m.name})`)].join(', ')}`);

describe("the model's Files list", () => {
  it('knows the folder a file is in, inside the model folder', () => {
    expect(folderInside('/lib/Riser/X2D/a.stl', '/lib/Riser')).toBe('X2D');
    expect(folderInside('/lib/Riser/a.3mf', '/lib/Riser/')).toBe('');
    expect(folderInside('/lib/Other/a.stl', '/lib/Riser')).toBeNull();
    expect(folderInside('C:\\lib\\Riser\\CAD\\b.step', 'C:\\lib\\Riser')).toBe('CAD');
  });

  it('groups print profiles, folders and the rest, with the missing files in their folder', () => {
    const groups = groupModelFiles(
      [file('/lib/Riser/v4.3mf'), file('/lib/Riser/old.3mf'), file('/lib/Riser/X2D/Drawer.stl'), file('/lib/Riser/CAD/a.step'), file('/lib/Riser/notes.stl')],
      '/lib/Riser',
      {
        profilePaths: new Set(['/lib/Riser/v4.3mf', '/lib/Riser/old.3mf']),
        missing: [
          { id: null, name: 'Gasket.stl', folder: 'X2D/', size: 5 },
          { id: null, name: 'Loose.stl', folder: null, size: 4 },
          { id: null, name: 'Panel.stl', folder: 'P2S/', size: 3 }
        ],
        missingProfiles: [{ id: '9', name: 'ASA' }]
      }
    );
    expect(names(groups)).toEqual([
      'Other files: notes.stl',
      'Print profiles: v4.3mf, old.3mf, (ASA)',
      'CAD: a.step',
      'P2S: (Panel.stl)',
      'X2D: Drawer.stl, (Gasket.stl)',
      'Not downloaded yet: (Loose.stl)'
    ]);
  });

  it('calls the only group Files, and finds files by name', () => {
    const groups = groupModelFiles([file('/lib/Bear/bear.stl'), file('/lib/Bear/bear.scad')], '/lib/Bear');
    expect(names(groups)).toEqual(['Files: bear.stl, bear.scad']);
    expect(names(filterGroups(groups, 'SCAD'))).toEqual(['Files: bear.scad']);
    expect(filterGroups(groups, 'nothing')).toEqual([]);
  });

  it('says how much of the site is in the library', () => {
    const details = { site: 'makerworld' } as MakerWorldDetails;
    const result = (have: number, total: number, profilesHave: number, profilesTotal: number): SiteDetailsResult => ({
      details,
      fetchedAt: null,
      stale: false,
      error: null,
      check: {
        folders: [],
        files: { total, have, missing: [], printerSkipped: 0 },
        profiles: { total: profilesTotal, have: profilesHave, missing: [] }
      }
    });
    expect(siteStatusLine(result(83, 83, 22, 22))).toBe('22 of 22 print profiles and 83 of 83 model files from MakerWorld are in the library.');
    expect(siteStatusLine(result(0, 83, 22, 22))).toBe(
      '22 of 22 print profiles and 0 of 83 model files from MakerWorld are in the library: the rest are listed, greyed.'
    );
    expect(siteStatusLine({ ...result(1, 1, 0, 0), details: { site: 'printables' } as MakerWorldDetails })).toBe(
      '1 of 1 file from Printables is in the library.'
    );
    expect(siteStatusLine({ ...result(0, 35, 0, 0), details: { site: 'printables' } as MakerWorldDetails })).toBe(
      '0 of 35 files from Printables are in the library: the rest are listed, greyed.'
    );
  });

  it('notes what each G-code file was sliced for, and lists the ones not downloaded', () => {
    const print = { printer: 'Prusa MK4S', material: 'PETG', seconds: 9000, grams: 40, layerHeight: 0.2, nozzle: 0.4 };
    const site: SiteDetailsResult = {
      details: {
        site: 'printables',
        files: [
          { id: '1', name: 'stand.stl', folder: null, size: 300, type: 'stl' },
          { id: '3', name: 'MK4.gcode', folder: null, size: 900, type: 'gcode', print },
          { id: '4', name: 'MINI.gcode', folder: null, size: 800, type: 'gcode', print: { ...print, printer: 'Prusa MINI' } },
          { id: '5', name: 'feet.stl', folder: null, size: 10, type: 'stl' }
        ]
      } as unknown as MakerWorldDetails,
      fetchedAt: null,
      stale: false,
      error: null,
      downloads: [
        { profileId: 'file:1', filePath: '/lib/Stand/stand.stl', fileName: 'stand.stl' },
        { profileId: 'file:3', filePath: '/lib/Stand/MK4.gcode', fileName: 'MK4.gcode' }
      ],
      check: { folders: ['/lib/Stand'], files: { total: 3, have: 2, printerSkipped: 1, missing: [{ id: '5', name: 'feet.stl', folder: null, size: 10 }] } }
    };
    const { listed, missing } = withSiteNotes([file('/lib/Stand/stand.stl'), file('/lib/Stand/MK4.gcode')], site);
    expect(listed.map((f) => f.note || '')).toEqual(['', 'Prusa MK4S · PETG · 0.2 mm layers · 0.4 mm nozzle · about 2 h 30 min · 40 g']);
    expect(missing.map((f) => [f.name, f.note || ''])).toEqual([
      ['feet.stl', ''],
      ['MINI.gcode', 'Sliced for Prusa MINI · PETG · 0.2 mm layers · 0.4 mm nozzle · about 2 h 30 min · 40 g']
    ]);
  });
});
