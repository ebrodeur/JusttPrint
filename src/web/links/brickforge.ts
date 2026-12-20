/** Add LEGO Set (BrickForgeDialog.tsx): what the server answers, and the words the dialog shows. */

export type LegoSource = 'converter' | 'parts';
export type LegoFormat = 'bambu' | 'orca' | 'none';

/** What the BrickForge Parts Library has of a set (src/server/brickforge.js partsCoverage). */
export interface PartsLibrary {
  available: number;
  total: number;
  missing: string[];
  complete: boolean;
  /** Formats ready to download at once. */
  ready: LegoFormat[];
  minifigures: number;
  stickers: number;
}

/** brickforge-look-up. */
export interface LegoSet {
  set: string;
  name: string | null;
  parts: number | null;
  image: string | null;
  partsLibrary: PartsLibrary | null;
  existing: Record<LegoSource, { filePath: string; fileName: string }[]>;
}

const FORMATS: Record<LegoFormat, { label: string; hint: string }> = {
  bambu: {
    label: '3MF for Bambu Studio',
    hint: 'Plates of up to 40 pieces, grouped by color, arranged for Bambu Studio. The 3MF projects become the model; any STL files stay in the ZIP, under Other Files.'
  },
  orca: {
    label: '3MF for Orca Slicer',
    hint: 'Plates grouped by color for Orca Slicer (arrange them in Orca). The 3MF projects become the model; the STL files stay in the ZIP, under Other Files.'
  },
  none: { label: 'STL files only', hint: 'One STL per piece, in a folder per color. The first is the model and the rest its parts: a big set has hundreds.' }
};

/**
 * The formats a source can make: the converter all three, the Parts Library Bambu 3MF or STL. For a
 * custom model the converter makes both 3MF projects at once, so it has one choice.
 */
export function formatsFor(source: LegoSource, kind: 'set' | 'moc' = 'set'): { id: LegoFormat; label: string; hint: string }[] {
  if (kind === 'moc' && source === 'converter') {
    return [
      {
        id: 'bambu',
        label: '3MF for Bambu Studio and Orca Slicer',
        hint: 'BrickForge makes a 3MF project for each slicer, with the plates grouped by color; both become the model. The STL files stay in the ZIP, under Other Files.'
      }
    ];
  }
  const ids: LegoFormat[] = source === 'parts' ? ['bambu', 'none'] : ['bambu', 'orca', 'none'];
  return ids.map((id) => ({ id, ...FORMATS[id] }));
}

/** The parts list files BrickForge reads (src/core/brickforge.js MOC_EXTENSIONS), for a file picker. */
export const MOC_ACCEPT = '.io,.ldr,.bsx,.xml,.csv,.pbg';

/** Whether a file is a parts list BrickForge reads. */
export const isMocFile = (name: string) => MOC_ACCEPT.split(',').some((ext) => name.toLowerCase().endsWith(ext));

/** A custom model's name from its file's name (src/core/brickforge.js mocName). */
export function mocName(value: string): string {
  const base = value.replace(/\\/g, '/').split('/').pop() || '';
  const text = base
    .replace(/\.(io|ldr|bsx|xml|csv|pbg)$/i, '')
    .replace(/_+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return text || 'Custom model';
}

/** "Has 21 of the set's 27 part types." and the like, for the Parts Library choice. */
export function partsLibraryLine(library: PartsLibrary | null): string {
  if (!library) return 'BrickForge could not say what it has of this set.';
  if (!library.available) return 'It has none of this set’s pieces yet.';
  const what = library.complete
    ? `Has the whole set (${library.total} part types)`
    : `Has ${library.available} of the set's ${library.total} part types; the rest are left out`;
  const ready = library.ready.length ? ', ready to download at once' : '';
  const left = [library.minifigures ? 'minifigures' : '', library.stickers ? 'stickers' : ''].filter(Boolean);
  return `${what}${ready}.${left.length ? ` Not included: ${left.join(' and ')}.` : ''}`;
}

/** What each format is called (src/core/brickforge.js FORMAT_LABELS). */
export const FORMAT_LABELS: Record<LegoFormat, string> = { bambu: FORMATS.bambu.label, orca: FORMATS.orca.label, none: FORMATS.none.label };

/**
 * The source and format last chosen in Add LEGO Set (kept in this browser), which Add Links uses
 * for the LEGO sets pasted there.
 */
export function legoChoice(): { source: LegoSource; format: LegoFormat } {
  const read = (key: string) => {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  };
  const source: LegoSource = read('justtprint.brickforgeSource') === 'parts' ? 'parts' : 'converter';
  const wanted = read('justtprint.brickforgeFormat') as LegoFormat;
  const formats = formatsFor(source).map((f) => f.id);
  return { source, format: formats.includes(wanted) ? wanted : formats[0] };
}
