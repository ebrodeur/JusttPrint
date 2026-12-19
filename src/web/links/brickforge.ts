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

/** The formats a source can make: the converter all three, the Parts Library Bambu 3MF or STL. */
export function formatsFor(source: LegoSource): { id: LegoFormat; label: string; hint: string }[] {
  const ids: LegoFormat[] = source === 'parts' ? ['bambu', 'none'] : ['bambu', 'orca', 'none'];
  return ids.map((id) => ({ id, ...FORMATS[id] }));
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
