import { describe, expect, it } from 'vitest';
import { isPrinterFile, startTicked, type SiteFile } from './FileChecklist';

const file = (id: string, kind: string, extra: Partial<SiteFile> = {}): SiteFile => ({ id, name: `${id}.${kind}`, size: 1, kind, model: false, ...extra });

describe('FileChecklist', () => {
  it('ticks what the server says, else the model files (older lists)', () => {
    expect(startTicked([file('a', 'stl', { model: true, ticked: true }), file('b', 'pdf', { ticked: true }), file('c', 'gcode', { ticked: false })])).toEqual([
      'a',
      'b'
    ]);
    expect(startTicked([file('a', 'stl', { model: true }), file('b', 'pdf')])).toEqual(['a']);
  });

  it('knows printer files by flag, else by kind', () => {
    expect(isPrinterFile(file('a', 'gcode'))).toBe(true);
    expect(isPrinterFile(file('b', 'sla'))).toBe(true);
    expect(isPrinterFile(file('c', 'ctb', { printer: true }))).toBe(true);
    expect(isPrinterFile(file('d', 'stl', { printer: false }))).toBe(false);
  });
});
