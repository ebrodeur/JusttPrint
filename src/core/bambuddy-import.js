'use strict';

/**
 * Import spools from Bambuddy's own inventory (fork: ebrodeur/JusttPrint). Takes what Bambuddy's
 * API returns for /api/v1/inventory/spools (server/bambuddy.js fetches it with an API key), or
 * the CSV its Inventory page exports (the same fields, one row per spool). Brands stay brands,
 * each brand + material + subtype + color becomes a filament here, storage locations become
 * places, and the spool's Bambu RFID (tray_uuid) is kept so the AMS finds it.
 *
 * Each spool keeps its Bambuddy id (source_ref bambuddy:<id>). Importing again adds only the new
 * ones, and with `update` (the default) brings the ones already here up to date: grams used and
 * whether they are archived, as Bambuddy follows them from the AMS.
 */

const crypto = require('crypto');
const v = require('./filament-values');
const { ensureBrand, saveProfile } = require('./filament-profiles');
const { saveSpool, archiveSpool } = require('./spools');
const { parseCsv } = require('./spool-transfer');

/** "FF8800FF" or "#ff8800" → "#ff8800". */
function hex(value) {
  const s = String(value ?? '')
    .trim()
    .replace(/^#/, '');
  return /^[0-9a-f]{8}$/i.test(s) ? v.color(s.slice(0, 6)) : v.color(s);
}

/** Bambuddy's extra_colors: "FF0000,00FF00FF" (6 or 8 hex digits each). */
const extraColors = (value) =>
  String(value ?? '')
    .split(/[,;\s]+/)
    .map(hex)
    .filter(Boolean);

/** A number from a JSON field or a CSV cell; null when empty or not a number. */
function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A date from Bambuddy (ISO, sometimes without a time zone: UTC), or null. */
function when(value) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) || !/T|\d:\d/.test(s) ? s : `${s}Z`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * The spools in what came in: Bambuddy's JSON (a list, or { spools: [...] }) or its CSV export
 * (text). Throws for anything else.
 * @param {unknown} data
 * @returns {Record<string, any>[]}
 */
function bambuddyRecords(data) {
  if (typeof data === 'string') {
    const { headers, rows } = parseCsv(data);
    const keys = headers.map((h) => h.trim().toLowerCase());
    if (!keys.includes('material') || !keys.includes('label_weight')) {
      throw new Error('This is not a Bambuddy inventory export: expected the columns material and label_weight');
    }
    return rows.map((row) => Object.fromEntries(keys.map((key, i) => [key, row[i] === undefined ? '' : row[i]])));
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray(/** @type {any} */ (data).spools)
      ? /** @type {any} */ (data).spools
      : null;
  if (!list) throw new Error('This is not Bambuddy’s spool list');
  return list.filter((record) => record && typeof record === 'object');
}

/** A place by name, made when missing. */
function ensureLocation(db, name, userId) {
  const clean = v.text(name, 100);
  if (!clean) return null;
  const found = db.prepare('SELECT id FROM storage_locations WHERE name = ? COLLATE NOCASE').get(clean);
  if (found) return found.id;
  const at = v.now();
  return Number(
    db.prepare('INSERT INTO storage_locations (name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?)').run(clean, v.id(userId), at, at).lastInsertRowid
  );
}

/** "PETG" + "HF" → "PETG HF"; "PLA" + "PLA Matte" → "PLA Matte". */
function filamentName(material, subtype) {
  if (!subtype) return material;
  return subtype.toLowerCase().startsWith(material.toLowerCase()) ? subtype : `${material} ${subtype}`;
}

/** The filament for a Bambuddy spool: one imported before, one of the same brand, name, material and color, or a new one. */
function profileFor(db, record, brandId, brandName) {
  const material = v.text(record.material, 50) || 'PLA';
  const subtype = v.text(record.subtype, 50);
  const colorName = v.text(record.color_name, 100);
  const colorHex = hex(record.rgba);
  const name = v.text(filamentName(material, subtype), 200) || material;
  const key = [brandName || '', material, subtype || '', colorName || '', colorHex || ''].join('|').toLowerCase();
  const ref = `bambuddy-filament:${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16)}`;
  const found = db.prepare('SELECT id FROM filament_profiles WHERE source_ref = ?').get(ref);
  if (found) return { id: found.id, created: false };
  const same = db
    .prepare(
      `SELECT id FROM filament_profiles WHERE COALESCE(brand_id, 0) = ? AND name = ? COLLATE NOCASE AND material = ? COLLATE NOCASE
         AND COALESCE(color_name, '') = ? COLLATE NOCASE AND COALESCE(color_hex, '') = ? COLLATE NOCASE`
    )
    .get(brandId || 0, name, material, colorName || '', colorHex || '');
  if (same) return { id: same.id, created: false };
  const profile = saveProfile(db, {
    brand_id: brandId,
    name,
    material,
    color_name: colorName,
    color_hex: colorHex,
    print_temp_min: num(record.nozzle_temp_min),
    print_temp_max: num(record.nozzle_temp_max) ?? num(record.nozzle_temp_min),
    source: 'bambuddy',
    source_ref: ref
  });
  return { id: profile.id, created: true };
}

/** Archived in Bambuddy: its archived_at (the export leaves archived spools out). */
const archivedIn = (record) => !!String(record.archived_at ?? '').trim();

/**
 * Import the spools in `data`. `locations` maps Bambuddy's location ids to their names (the API
 * gives spools a location_id). Returns how many came in, were brought up to date, were already
 * here unchanged, could not be read (with the first few reasons), and the brands, filaments and
 * places made.
 * @param {any} db
 * @param {unknown} data
 * @param {{ userId?: number | null, update?: boolean, locations?: Map<number, string> }} [options]
 */
function importBambuddy(db, data, { userId = null, update = true, locations = new Map() } = {}) {
  const records = bambuddyRecords(data);
  const summary = {
    total: records.length,
    imported: 0,
    updated: 0,
    alreadyHere: 0,
    skipped: 0,
    problems: /** @type {string[]} */ ([]),
    brands: 0,
    profiles: 0,
    locations: 0
  };
  const brandsBefore = db.prepare('SELECT COUNT(*) AS n FROM filament_brands').get().n;
  const locationsBefore = db.prepare('SELECT COUNT(*) AS n FROM storage_locations').get().n;
  db.transaction(() => {
    records.forEach((record, index) => {
      const bambuddyId = v.id(record.id);
      const ref = bambuddyId ? `bambuddy:${bambuddyId}` : null;
      try {
        const initial = num(record.label_weight) || 1000;
        if (initial <= 0) throw new Error('Its label weight is not a number of grams');
        const used = Math.min(Math.max(0, num(record.weight_used) ?? 0), initial);
        const archived = archivedIn(record);
        const here = ref ? db.prepare('SELECT id, initial_weight, used_weight, status FROM spools WHERE source_ref = ?').get(ref) : null;
        if (here) {
          const status = archived ? 'archived' : here.status === 'archived' ? 'storage' : here.status;
          const changed = Math.abs(Number(here.used_weight) - used) >= 0.05 || Number(here.initial_weight) !== initial || status !== here.status;
          if (!update || !changed) {
            summary.alreadyHere++;
            return;
          }
          const last = when(record.last_used);
          db.prepare('UPDATE spools SET initial_weight = ?, used_weight = ?, last_used_at = COALESCE(?, last_used_at), updated_at = ? WHERE id = ?').run(
            initial,
            used,
            last,
            v.now(),
            here.id
          );
          if (status !== here.status) archiveSpool(db, here.id, status === 'archived');
          summary.updated++;
          return;
        }
        const brandName = v.text(record.brand, 100);
        const brandId = ensureBrand(db, brandName);
        const profile = profileFor(db, record, brandId, brandName);
        if (profile.created) summary.profiles++;
        const extras = extraColors(record.extra_colors);
        const place = locations.get(Number(record.location_id)) || record.storage_location;
        const costPerKg = num(record.cost_per_kg);
        const spool = saveSpool(
          db,
          {
            profile_id: profile.id,
            brand_id: brandId,
            location_id: ensureLocation(db, place, userId),
            material: record.material,
            material_type: v.text(record.subtype, 100),
            color_hex: hex(record.rgba),
            color_hex_2: extras[0],
            color_hex_3: extras[1],
            color_hex_4: extras[2],
            initial_weight: initial,
            used_weight: used,
            spool_weight: num(record.core_weight) || null,
            purchase_price: costPerKg !== null && costPerKg > 0 ? Math.round(costPerKg * initial) / 1000 : null,
            notes: record.note,
            status: archived ? 'archived' : 'storage',
            source_ref: ref
          },
          { userId }
        );
        const created = when(record.created_at);
        const last = when(record.last_used);
        db.prepare('UPDATE spools SET registered_at = COALESCE(?, registered_at), last_used_at = ? WHERE id = ?').run(created, last, spool.id);
        // The spool's Bambu RFID: the AMS then knows it (printer-ams.js), unless another spool here has it.
        const tray = v.text(record.tray_uuid, 100);
        if (tray && /^[0-9a-f]{16,64}$/i.test(tray) && !/^0+$/.test(tray)) {
          const taken = db.prepare('SELECT 1 FROM spools WHERE bambu_tray_uuid = ? AND id != ?').get(tray, spool.id);
          if (!taken) db.prepare('UPDATE spools SET bambu_tray_uuid = ? WHERE id = ?').run(tray, spool.id);
        }
        summary.imported++;
      } catch (error) {
        summary.skipped++;
        if (summary.problems.length < 5) summary.problems.push(`Spool ${bambuddyId ?? index + 1}: ${error.message}`);
      }
    });
  })();
  summary.brands = db.prepare('SELECT COUNT(*) AS n FROM filament_brands').get().n - brandsBefore;
  summary.locations = db.prepare('SELECT COUNT(*) AS n FROM storage_locations').get().n - locationsBefore;
  return summary;
}

module.exports = { importBambuddy, bambuddyRecords, hex, extraColors, filamentName, when };
