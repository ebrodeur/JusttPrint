'use strict';

/**
 * LEGO sets from BrickForge (brickforge.xyz), which turns a set's parts into printable files on
 * request and hands them out as one ZIP. Two sources:
 *
 * - converter: every piece of any set, converted from the LDraw parts library (bambu, orca or no 3MF);
 * - parts: only pieces from the BrickForge Parts Library, modeled by hand for printing (bambu or STL),
 *   some sets ready-made.
 *
 * What is pure lives here (no network, no files): set numbers in pasted text or links, the source
 * link a set's files keep, and which files of the ZIP go where. src/server/brickforge.js does the rest.
 */

const path = require('path');

const HOST = 'https://brickforge.xyz';

/** Where a set's files come from: the label, the site name folder names use, and the source link the files keep. */
const SOURCES = {
  converter: {
    label: 'BrickForge',
    site: 'brickforge',
    /** @param {string} set */
    url: (set) => `${HOST}/#set=${set}`,
    /** @param {string} name a custom model's name */
    mocUrl: (name) => `${HOST}/#moc=${encodeURIComponent(name)}`,
    formats: ['bambu', 'orca', 'none']
  },
  parts: {
    label: 'BrickForge Parts Library',
    site: 'brickforge-parts',
    /** @param {string} set */
    url: (set) => `${HOST}/brickforge-parts#set=${set}`,
    /** @param {string} name a custom model's name */
    mocUrl: (name) => `${HOST}/brickforge-parts#moc=${encodeURIComponent(name)}`,
    formats: ['bambu', 'none']
  }
};

/** What each format gives, as the import dialog says it. */
const FORMAT_LABELS = {
  bambu: '3MF for Bambu Studio',
  orca: '3MF for Orca Slicer',
  none: 'STL files only'
};

/** A set number as BrickForge (and Rebrickable) write it: "10281-1"; "10281" means its first version. */
const SET_NUMBER = /^(\d{3,7})(?:-(\d{1,3}))?$/;

/**
 * The set a line of text names, or null: a set number ("10281", "10281-1"), or a set's page on
 * Rebrickable, Brickset, LEGO.com or BrickForge (with "#set=10281-1" or "?set=10281-1").
 * Answers "10281-1".
 * @param {string} raw
 */
function parseSetRef(raw) {
  const text = String(raw || '')
    .trim()
    .replace(/^#/, '');
  if (!text) return null;
  const plain = SET_NUMBER.exec(text);
  if (plain) return setNumber(plain[1], plain[2]);
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch (_) {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const piece = (pattern, value) => {
    const match = pattern.exec(value);
    return match ? setNumber(match[1], match[2]) : null;
  };
  if (host === 'brickforge.xyz') {
    const given = new URLSearchParams(url.hash.replace(/^#/, '')).get('set') || url.searchParams.get('set');
    return given ? piece(/^(\d{3,7})(?:-(\d{1,3}))?$/, given.trim()) : null;
  }
  if (host === 'rebrickable.com' || host === 'brickset.com') return piece(/^\/sets\/(\d{3,7})(?:-(\d{1,3}))?(?:\/|$)/, url.pathname);
  // lego.com/en-us/product/bonsai-tree-10281
  if (host === 'lego.com' || host.endsWith('.lego.com')) return piece(/\/product\/(?:[^/]*-)?(\d{4,7})(?:-(\d{1,3}))?\/?$/, url.pathname);
  return null;
}

/** "10281", "1" → "10281-1". */
function setNumber(number, version) {
  return `${number}-${Number(version || 1)}`;
}

/** Every set named in pasted text, one per line, without repeats. */
function findSets(text) {
  const sets = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    for (const word of line.trim().split(/\s+/)) {
      const set = parseSetRef(word);
      if (set && !sets.includes(set)) sets.push(set);
    }
  }
  return sets;
}

/**
 * LEGO sets in text pasted into Add Links: a line that is only a set number ("10281", "10281-1"),
 * or a set's page on Rebrickable, Brickset, LEGO.com or BrickForge anywhere on a line. A number
 * among other words is not taken for a set. Answers { sets: ["10281-1"], raws: [the links as pasted] }.
 * @param {string} text
 */
function findSetLines(text) {
  const sets = [];
  const raws = [];
  const add = (set) => {
    if (set && !sets.includes(set)) sets.push(set);
  };
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (SET_NUMBER.test(trimmed)) {
      add(parseSetRef(trimmed));
      continue;
    }
    for (const candidate of line.match(/(?:https?:\/\/|www\.)[^\s<>"']+|\b(?:rebrickable\.com|brickset\.com|lego\.com|brickforge\.xyz)\/[^\s<>"']+/gi) || []) {
      const set = parseSetRef(candidate.replace(/[)\]>.,;'"]+$/, ''));
      if (set) {
        add(set);
        raws.push(candidate);
      }
    }
  }
  return { sets, raws };
}

/** The source link a set's files keep: { source, set } back from it, or null for other links. */
function parseSourceUrl(raw) {
  const text = String(raw || '');
  for (const [source, info] of Object.entries(SOURCES)) {
    const base = info.url('');
    if (text.startsWith(base)) {
      const set = text.slice(base.length);
      return SET_NUMBER.test(set) ? { source, set } : null;
    }
  }
  return null;
}

/** Which source a value names (converter unless it is the Parts Library). */
const sourceOf = (value) => (value === 'parts' ? 'parts' : 'converter');

/** The format a source can make: the one asked for when it can, else its first. */
function formatFor(source, format) {
  const formats = SOURCES[sourceOf(source)].formats;
  return formats.includes(format) ? format : formats[0];
}

/**
 * The details a set's folder is named with (name-format.js): "[BrickForge] LEGO [10281-1] Bonsai Tree"
 * with the format "[{Site}] {Designer} [{Site Id}] {Title}".
 * @param {{ source: string, set: string, name?: string | null }} set
 */
function folderDetails({ source, set, name }) {
  return {
    site: SOURCES[sourceOf(source)].site,
    id: set,
    title: name || `LEGO set ${set}`,
    titleEnglish: null,
    designer: { name: 'LEGO', handle: 'LEGO' },
    license: null
  };
}

/** The parts list files BrickForge makes a custom model (a MOC) from, as its page lists them: Studio .io, LDraw .ldr, BrickStore .bsx, BrickLink .xml, .csv and .pbg. */
const MOC_EXTENSIONS = ['.io', '.ldr', '.bsx', '.xml', '.csv', '.pbg'];

/** Whether a file name is a parts list BrickForge reads. */
const isMocFile = (name) => MOC_EXTENSIONS.includes(path.extname(String(name || '')).toLowerCase());

/** A custom model's name: the one given, else the file's name without its extension; tidied, at most 120 characters. */
function mocName(value) {
  const base = path.basename(String(value || '').replace(/\\/g, '/'));
  const stem = base.replace(/\.(io|ldr|bsx|xml|csv|pbg)$/i, '');
  const text = stem
    .replace(/[_]+/g, ' ')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return text || 'Custom model';
}

/**
 * The details a custom model's folder is named with: "[BrickForge] My Castle" with the format
 * "[{Site}] {Designer} [{Site Id}] {Title}" (no designer, no number).
 * @param {{ source: string, name: string }} model
 */
function mocFolderDetails({ source, name }) {
  return { site: SOURCES[sourceOf(source)].site, id: null, title: name, titleEnglish: null, designer: { name: null, handle: null }, license: null };
}

/**
 * The text a custom model's main model is described with (Markdown).
 * @param {{ source: string, name: string, fileName: string, format: string, converted?: { done: number, total: number } | null }} info
 */
function describeMoc({ source, name, fileName, format, converted = null }) {
  const parts = sourceOf(source) === 'parts';
  const lines = [
    `Custom LEGO model **${name}**, made printable ${
      parts
        ? 'from the **BrickForge Parts Library**: pieces modeled by hand for printing. Pieces not in the library are left out.'
        : 'by **BrickForge**, which converts each piece from the LDraw parts library and repairs it for printing.'
    }`,
    '',
    `- Parts list: ${path.basename(String(fileName || ''))} (under Other Files)`,
    `- Format: ${parts ? FORMAT_LABELS[format] || format : '3MF for Bambu Studio and for Orca Slicer'}`
  ];
  if (converted && converted.total) {
    lines.push(
      `- Converted: ${converted.done} of ${converted.total} part types${converted.done < converted.total ? ' (the parts list marks the missing ones in red)' : ''}`
    );
  }
  lines.push('- The spreadsheet of parts (with filament suggestions) is under Other Files.');
  lines.push('', 'Check the plates, colors, orientation and supports before printing: see [the BrickForge guide](https://brickforge.xyz/guide)');
  return lines.join('\n');
}

/** Kinds of files a set's ZIP holds that the library shows as models. */
const PROJECT = /\.3mf$/i;
const SHAPE = /\.(stl|obj)$/i;

/**
 * Where each file of a set's ZIP goes, by its path in the ZIP ("White/3005_Brick_1_x_1_1.stl"):
 *
 * - 3MF projects: into the set's folder, as models (the first one is the main model);
 * - STL files: when there are 3MF projects, they stay in the ZIP, which is kept in other/ (a big set
 *   has hundreds; the 3MF projects hold them already); without 3MF projects, into the set's folder
 *   with their color folders, as the model's parts;
 * - anything else (the parts list spreadsheet, a README): into other/, which scans leave out.
 *
 * Answers { models: [rel], other: [rel], inZip: [rel], keepZip, main } with `main` the main model's
 * path, or null when the library should pick it.
 * @param {string[]} entries
 */
function planFiles(entries) {
  const rels = entries.filter(Boolean);
  const projects = rels.filter((rel) => PROJECT.test(rel)).sort(byName);
  const shapes = rels.filter((rel) => SHAPE.test(rel));
  const models = projects.length ? projects : shapes.sort(byName);
  const inZip = projects.length ? shapes : [];
  const other = rels.filter((rel) => !PROJECT.test(rel) && !SHAPE.test(rel));
  // BrickForge numbers its color projects (parts_colored_bambu_01.3mf): the first is the main one.
  const main = projects.find((rel) => /colored\D*0*1\.3mf$/i.test(path.basename(rel))) || projects[0] || null;
  return { models, other, inZip, keepZip: inZip.length > 0, main };
}

const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * The text a set's main model is described with (Markdown).
 * @param {{ source: string, set: string, name?: string | null, parts?: number | null, format: string, converted?: { done: number, total: number } | null, missing?: string[] }} info
 */
function describeSet({ source, set, name, parts, format, converted = null, missing = [] }) {
  const from =
    sourceOf(source) === 'parts'
      ? 'from the **BrickForge Parts Library**: pieces modeled by hand for printing. Pieces not in the library are left out.'
      : 'by **BrickForge**, which converts each piece from the LDraw parts library and repairs it for printing.';
  const lines = [
    `LEGO set **${set}**${name ? ` ${name}` : ''}${parts ? ` (${parts} pieces)` : ''}, made printable ${from}`,
    '',
    `- Format: ${FORMAT_LABELS[format] || format}`
  ];
  if (converted && converted.total) {
    lines.push(
      `- Converted: ${converted.done} of ${converted.total} part types${converted.done < converted.total ? ' (the parts list marks the missing ones in red)' : ''}`
    );
  }
  if (missing.length)
    lines.push(`- Not in the Parts Library: ${missing.slice(0, 60).join(', ')}${missing.length > 60 ? ` and ${missing.length - 60} more` : ''}`);
  lines.push('- The parts list (a spreadsheet, with filament suggestions) is under Other Files.');
  if (format !== 'none' && sourceOf(source) === 'converter') lines.push('- Every piece as an STL, by color, is in the ZIP under Other Files.');
  lines.push('', 'Check the plates, colors, orientation and supports before printing: see [the BrickForge guide](https://brickforge.xyz/guide)');
  return lines.join('\n');
}

/**
 * What a conversion is doing, from BrickForge's progress answer, for the import dialog.
 * @param {any} data
 */
function progressText(data) {
  const status = String((data && data.status) || '');
  const progress = (data && data.progress) || {};
  const queue = (data && data.queue) || {};
  if (status === 'QUEUED') {
    const wait = queue.estimated_wait_seconds;
    const minutes = wait && wait.high != null ? Math.max(1, Math.ceil(Number(wait.high) / 60)) : null;
    return queue.position ? `In BrickForge's queue: number ${queue.position}${minutes ? `, about ${minutes} min` : ''}` : 'Waiting for BrickForge';
  }
  if (status === 'PACKAGING') return 'BrickForge is building the download';
  if (['RESERVED', 'RUNNING', 'RETRYING'].includes(status)) {
    return progress.total_parts
      ? `BrickForge is converting the parts: ${progress.completed_parts || 0} of ${progress.total_parts}`
      : 'BrickForge is converting the parts';
  }
  if (status === 'SUCCESS') return 'BrickForge has the files ready';
  return status ? `BrickForge: ${status.toLowerCase()}` : 'Waiting for BrickForge';
}

module.exports = {
  FORMAT_LABELS,
  HOST,
  MOC_EXTENSIONS,
  SOURCES,
  describeMoc,
  describeSet,
  findSetLines,
  findSets,
  folderDetails,
  formatFor,
  isMocFile,
  mocFolderDetails,
  mocName,
  parseSetRef,
  parseSourceUrl,
  planFiles,
  progressText,
  sourceOf
};
