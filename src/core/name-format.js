'use strict';

/**
 * Folder name formats for models downloaded from a site (Settings → Organize → Download folder
 * name, or JUSTTPRINT_FOLDER_FORMAT), in the spirit of Radarr's naming tokens:
 *
 *   [{Site}] {Designer} [{Site Id}] {Title}   →   [Printables] jdoe [3161] Benchy Tugboat
 *
 * A "/" in the format makes folders inside folders ({Site}/{Designer}/{Title}). A token with no
 * value is left out, and brackets left empty by it go too ("[] Title" → "Title"). Every folder
 * name is made safe with safeStem (no path characters, cut at a word when too long). An empty
 * format is the long-standing "{Title}".
 */

const { safeStem } = require('./makerworld');

const DEFAULT_FOLDER_FORMAT = '{Title}';

const SITE_LABELS = {
  printables: 'Printables',
  thingiverse: 'Thingiverse',
  makerworld: 'MakerWorld',
  brickforge: 'BrickForge',
  'brickforge-parts': 'BrickForge Parts'
};

/**
 * Token name → [description, value(details, ctx)].
 * @type {Record<string, [string, (details: any, ctx: { date: Date }) => string | null | undefined]>}
 */
const TOKENS = {
  Site: ['The site, as it writes its name (Printables)', (d) => SITE_LABELS[d.site] || d.site],
  site: ['The site in lower case (printables)', (d) => d.site],
  'Site Id': ["The model's number on the site (3161)", (d) => d.id],
  Designer: ["The designer's account name, which does not change (jdoe)", (d) => d.designer && (d.designer.handle || d.designer.name)],
  'Designer Name': ["The designer's display name (John Doe)", (d) => d.designer && (d.designer.name || d.designer.handle)],
  Title: ["The model's English title, else its title", (d) => d.titleEnglish || d.title],
  'Original Title': ["The model's title as the site shows it", (d) => d.title || d.titleEnglish],
  License: ["The model's license", (d) => d.license],
  'Import Date': ['The day it was downloaded (2026-12-06)', (_d, ctx) => isoDay(ctx.date)]
};

function isoDay(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const TOKEN_PATTERN = /\{([^{}]+)\}/g;

/** The tokens a format uses that do not exist: [] when it is fine. */
function unknownTokens(format) {
  const unknown = [];
  for (const [, name] of String(format || '').matchAll(TOKEN_PATTERN)) if (!TOKENS[name] && !unknown.includes(name)) unknown.push(name);
  return unknown;
}

/**
 * A format as typed, checked: trimmed, '' for the default, or throws with what is wrong.
 * @param {string} format
 */
function cleanFormat(format) {
  const text = String(format || '')
    .trim()
    .replace(/\\/g, '/');
  if (!text) return '';
  const unknown = unknownTokens(text);
  if (unknown.length)
    throw new Error(
      `unknown token${unknown.length > 1 ? 's' : ''} ${unknown.map((t) => `{${t}}`).join(', ')} (known: ${Object.keys(TOKENS)
        .map((t) => `{${t}}`)
        .join(', ')})`
    );
  if (!/\{[^{}]+\}/.test(text)) throw new Error('the format needs at least one token, such as {Title}');
  if (text.split('/').some((part) => part.trim() === '' || part.trim() === '.' || part.trim() === '..'))
    throw new Error('empty or "." folder names are not allowed between slashes');
  return text;
}

/** One folder name: tokens filled in, brackets left empty removed, spaces and dangling separators tidied. */
function fillPart(part, details, ctx) {
  let text = part.replace(TOKEN_PATTERN, (_whole, name) => {
    const value = TOKENS[name] ? TOKENS[name][1](details, ctx) : null;
    // A value with path characters or brackets of its own must not split or unbalance the name.
    return value === null || value === undefined
      ? ''
      : String(value)
          .replace(/[\\/]+/g, ' ')
          .trim();
  });
  // "[]", "()", "{}" and "[ ]" left by a token without a value.
  for (let i = 0; i < 3; i++) text = text.replace(/\[\s*\]|\(\s*\)|\{\s*\}/g, '');
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–_.,;:]+|[\s\-–_,;:]+$/g, '')
    .replace(/(\s[-–_]){2,}\s/g, ' - ')
    .trim();
}

/**
 * The folders for a downloaded model: ['[Printables] jdoe [3161] Benchy'], or several for a format
 * with "/". Never empty: a folder name with nothing left in it is the site and the number, else "Model".
 * @param {string | null | undefined} format
 * @param {any} details site details (site-model-details.js)
 * @param {{ date?: Date }} [options]
 * @returns {string[]}
 */
function folderParts(format, details, { date = new Date() } = {}) {
  const ctx = { date };
  let text;
  try {
    text = cleanFormat(format || '') || DEFAULT_FOLDER_FORMAT;
  } catch (_) {
    text = DEFAULT_FOLDER_FORMAT;
  }
  const fallback = [SITE_LABELS[details.site] || details.site, details.id].filter(Boolean).join(' ') || 'Model';
  return text.split('/').map((part) => {
    // 150 characters: room for the site, designer and number before an 80-character title.
    const name = safeStem(fillPart(part, details || {}, ctx), 150, 240);
    return name && name !== 'MakerWorld model' ? name : safeStem(fallback, 150, 240) || 'Model';
  });
}

/** Settings → Organize: what the tokens are, for the help under the field. */
function tokenList() {
  return Object.entries(TOKENS).map(([name, [description]]) => ({ token: `{${name}}`, description }));
}

/** A made-up model for the preview in Settings. */
const SAMPLE_DETAILS = {
  site: 'printables',
  id: '3161',
  title: '3DBenchy - The jolly 3D printing torture-test',
  titleEnglish: null,
  designer: { name: 'CreativeTools', handle: 'CreativeTools', url: null },
  license: 'Creative Commons — Attribution — No Derivatives'
};

module.exports = { DEFAULT_FOLDER_FORMAT, SAMPLE_DETAILS, TOKENS, cleanFormat, folderParts, tokenList, unknownTokens };
