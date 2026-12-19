'use strict';

/**
 * Where a model came from, by its source link (models.source): the sites JusttPrint downloads
 * from, another site, or no source at all. The Library's Source filter (FacetBar) lists them with
 * how many models each has; model-filters.js narrows the library to one.
 */

/** The sites, in the order the Source filter lists them; `hosts` match the source link's host and its subdomains. */
const SOURCE_SITES = [
  { id: 'makerworld', label: 'MakerWorld', hosts: ['makerworld.com'] },
  { id: 'printables', label: 'Printables', hosts: ['printables.com'] },
  { id: 'thingiverse', label: 'Thingiverse', hosts: ['thingiverse.com'] },
  { id: 'brickforge', label: 'BrickForge', hosts: ['brickforge.xyz'] }
];

/** Every Source filter value: the sites, "other" (another site's link) and "none" (no source). */
const SOURCE_IDS = [...SOURCE_SITES.map((site) => site.id), 'other', 'none'];

/** SQL that is true when `column` is a link to one of `hosts` (https://host/…, https://www.host/…). */
function hostSql(column, hosts, params) {
  const parts = [];
  for (const host of hosts) {
    parts.push(`LOWER(${column}) LIKE ?`, `LOWER(${column}) LIKE ?`);
    params.push(`%://${host}%`, `%.${host}%`);
  }
  return `(${parts.join(' OR ')})`;
}

const hasSource = (column) => `(${column} IS NOT NULL AND TRIM(${column}) != '')`;

/**
 * The SQL condition for a Source filter value, its parameters added to `params`; null for an
 * unknown value (no filter).
 * @param {string} id
 * @param {unknown[]} params
 * @param {string} [column]
 */
function sourceConditionSql(id, params, column = 'source') {
  const value = String(id || '')
    .trim()
    .toLowerCase();
  if (value === 'none') return `NOT ${hasSource(column)}`;
  if (value === 'other') {
    const sites = SOURCE_SITES.map((site) => hostSql(column, site.hosts, params)).join(' OR ');
    return `(${hasSource(column)} AND NOT (${sites}))`;
  }
  const site = SOURCE_SITES.find((s) => s.id === value);
  return site ? hostSql(column, site.hosts, params) : null;
}

/**
 * Which Source filter value a source link belongs to: a site's id, "other" or "none".
 * @param {string | null | undefined} url
 */
function sourceOfUrl(url) {
  const text = String(url || '').trim();
  if (!text) return 'none';
  let host = '';
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`).hostname.toLowerCase();
  } catch (_) {
    return 'other';
  }
  const site = SOURCE_SITES.find((s) => s.hosts.some((h) => host === h || host.endsWith(`.${h}`)));
  return site ? site.id : 'other';
}

/**
 * Each Source filter value with how many models have it (parts not counted): [{ id, label, count }],
 * in SOURCE_IDS order, without the ones no model has.
 * @param {any} db
 */
function sourceCounts(db) {
  const { notPartSql } = require('./model-parts');
  const counts = new Map();
  const rows = db.prepare(`SELECT source, COUNT(*) AS count FROM models WHERE ${notPartSql(db)} GROUP BY source`).all();
  for (const row of rows) {
    const id = sourceOfUrl(row.source);
    counts.set(id, (counts.get(id) || 0) + row.count);
  }
  const label = (id) => (id === 'other' ? 'Other sites' : id === 'none' ? 'No source' : (SOURCE_SITES.find((s) => s.id === id) || { label: id }).label);
  return SOURCE_IDS.filter((id) => counts.get(id)).map((id) => ({ id, label: label(id), count: counts.get(id) }));
}

module.exports = { SOURCE_IDS, SOURCE_SITES, sourceConditionSql, sourceCounts, sourceOfUrl };
