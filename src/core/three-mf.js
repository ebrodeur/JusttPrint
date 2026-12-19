'use strict';

const database = require('./database');
const fs = require('fs');
const { parseZipPath } = require('./library-paths');
const { htmlToMarkdown, boostTexts, withoutBoostTexts } = require('./html-markdown');
const { extractModelFromZip, find3dModelZipEntry, isLikelyValidZipBuffer, isMacOsResourceForkEntry, openZip } = require('./zip-entries');

// Helper function to clean HTML entities and special characters from description text
function cleanDescriptionText(text) {
  if (!text) return text;

  let cleaned = text;

  // First, decode double-encoded HTML entities (e.g., &amp;lt; becomes &lt;, &amp;#34; becomes &#34;)
  // This handles cases where entities are encoded multiple times
  let previousCleaned = '';
  while (cleaned !== previousCleaned) {
    previousCleaned = cleaned;
    cleaned = cleaned.replace(/&amp;(#?\w+;)/g, '&$1');
  }

  // Decode common HTML entities
  cleaned = cleaned.replace(/&lt;/g, '<');
  cleaned = cleaned.replace(/&gt;/g, '>');
  cleaned = cleaned.replace(/&quot;/g, '"');
  cleaned = cleaned.replace(/&#34;/g, '"');
  cleaned = cleaned.replace(/&#39;/g, "'");
  cleaned = cleaned.replace(/&apos;/g, "'");
  cleaned = cleaned.replace(/&nbsp;/g, ' ');
  cleaned = cleaned.replace(/&#160;/g, ' ');
  cleaned = cleaned.replace(/&amp;/g, '&');

  // Remove HTML tags (including nested tags and multiline)
  cleaned = cleaned.replace(/<[^>]*>/g, '');

  // Decode any remaining numeric entities (decimal and hexadecimal)
  cleaned = cleaned.replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(parseInt(dec, 10)));
  cleaned = cleaned.replace(/&#x([0-9a-fA-F]+);/gi, (match, hex) => String.fromCharCode(parseInt(hex, 16)));

  // Clean up whitespace - replace multiple spaces/newlines/tabs with single space
  cleaned = cleaned.replace(/\s+/g, ' ');

  // Trim leading/trailing whitespace
  cleaned = cleaned.trim();

  return cleaned;
}

// Helper function to parse 3MF model XML and extract metadata
function parse3MFModelXML(xmlContent) {
  const metadata = {
    designer: null,
    title: null,
    notes: /** @type {string | null} */ (null),
    license: null
  };

  try {
    // Match <metadata ...> regardless of attribute order (some writers put type before name)
    const metadataPattern = /<metadata\b([^>]*)>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/metadata>/gi;
    let match;

    while ((match = metadataPattern.exec(xmlContent)) !== null) {
      const attrChunk = match[1];
      const nameMatch = attrChunk.match(/\bname\s*=\s*["']([^"']+)["']/i);
      if (!nameMatch) continue;
      const fieldName = nameMatch[1].trim();
      const fieldValue = match[2].trim();

      // If the value is in a CDATA section, it's already extracted by the regex
      // Otherwise, handle any remaining encoding

      // Map XML metadata names to database fields
      if (fieldName === 'Designer' && fieldValue) {
        metadata.designer = fieldValue;
      } else if (fieldName === 'Title' && fieldValue) {
        // A Title is a name, not a file: "Dragon.3mf" → "Dragon".
        metadata.title = fieldValue.replace(/\.(3mf|stl|obj|step|stp)$/i, '').trim() || fieldValue;
      } else if (fieldName === 'Description' && fieldValue) {
        // MakerWorld puts the page's HTML here: kept as Markdown, with its paragraphs and lists.
        metadata.notes = htmlToMarkdown(fieldValue) || null;
      } else if (fieldName === 'License' && fieldValue) {
        metadata.license = fieldValue;
      }
    }
  } catch (error) {
    console.error('Error parsing 3MF model XML:', error);
  }

  return metadata;
}

// Helper function to filter 3MF metadata based on user settings
function filter3MFMetadataBySettings(metadata) {
  const filtered = {
    designer: null,
    title: null,
    notes: null,
    license: null
  };

  try {
    // Get settings from database (default to '1' if not set)
    const enableDesigner = database.db.prepare('SELECT value FROM settings WHERE key = ?').get('enable3MFDesigner');
    const enableTitle = database.db.prepare('SELECT value FROM settings WHERE key = ?').get('enable3MFTitle');
    const enableLicense = database.db.prepare('SELECT value FROM settings WHERE key = ?').get('enable3MFLicense');
    const enableNotes = database.db.prepare('SELECT value FROM settings WHERE key = ?').get('enable3MFNotes');

    // Include field if setting is '1' or not set (default enabled)
    if (metadata.designer && (enableDesigner?.value === '1' || !enableDesigner)) {
      filtered.designer = metadata.designer;
    }
    if (metadata.title && (enableTitle?.value === '1' || !enableTitle)) {
      filtered.title = metadata.title;
    }
    if (metadata.license && (enableLicense?.value === '1' || !enableLicense)) {
      filtered.license = metadata.license;
    }
    if (metadata.notes && (enableNotes?.value === '1' || !enableNotes)) {
      filtered.notes = metadata.notes;
    }
  } catch (error) {
    console.error('Error filtering 3MF metadata by settings:', error);
    // On error, return original metadata (fail open)
    return metadata;
  }

  return filtered;
}

/** The raw Description metadata of a 3MF's model XML (as written: often entity-encoded HTML), or null. */
function rawDescriptionOf(xmlContent) {
  const pattern = /<metadata\b([^>]*)>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/metadata>/gi;
  let match;
  while ((match = pattern.exec(String(xmlContent || ''))) !== null) {
    const name = match[1].match(/\bname\s*=\s*["']([^"']+)["']/i);
    if (name && name[1].trim() === 'Description' && match[2].trim()) return match[2].trim();
  }
  return null;
}

const DESCRIPTIONS_KEY = 'threeMfDescriptionsMarkdown';

/**
 * Once: 3MF models whose description was flattened to one line by earlier versions (all tags and
 * line breaks removed) get it again as Markdown, read from the file. A description someone edited
 * (it no longer matches the flattened file text) is left alone. Returns how many changed.
 */
async function upgradeDescriptions({ force = false } = {}) {
  const db = database.db;
  const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(DESCRIPTIONS_KEY);
  if (!force && done && done.value === '1') return 0;
  const rows = db
    .prepare(
      "SELECT id, filePath, description FROM models WHERE lower(filePath) LIKE '%.3mf' AND instr(filePath, '::') = 0 AND description IS NOT NULL AND description != ''"
    )
    .all();
  const save = db.prepare('UPDATE models SET description = ? WHERE id = ?');
  let changed = 0;
  for (const row of rows) {
    let raw = null;
    try {
      const data = await fs.promises.readFile(row.filePath);
      if (!isLikelyValidZipBuffer(data)) continue;
      const entry = find3dModelZipEntry(openZip(data));
      if (entry && !entry.dir) raw = rawDescriptionOf(entry.read('string'));
    } catch (_) {
      continue;
    }
    if (!raw || cleanDescriptionText(raw) !== String(row.description).trim()) continue;
    const markdown = htmlToMarkdown(raw);
    if (!markdown || markdown === row.description) continue;
    save.run(markdown, row.id);
    changed += 1;
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(DESCRIPTIONS_KEY, '1');
  if (changed) console.log(`[3MF] Gave ${changed} model description(s) back their paragraphs and lists.`);
  return changed;
}

const BOOST_KEY = 'threeMfDescriptionsBoostRemoved';

/**
 * Once: 3MF models whose description still holds MakerWorld's "Boost Me" tip box as text (saved
 * by earlier versions) lose it, read from the file so only that text comes out. The rest of the
 * description, edited or not, stays as it is. Returns how many changed.
 */
async function removeBoostText({ force = false } = {}) {
  const db = database.db;
  const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(BOOST_KEY);
  if (!force && done && done.value === '1') return 0;
  const rows = db
    .prepare("SELECT id, filePath, description FROM models WHERE lower(filePath) LIKE '%.3mf' AND instr(filePath, '::') = 0 AND description LIKE '%Boost Me%'")
    .all();
  const save = db.prepare('UPDATE models SET description = ? WHERE id = ?');
  let changed = 0;
  for (const row of rows) {
    let raw = null;
    try {
      const data = await fs.promises.readFile(row.filePath);
      if (!isLikelyValidZipBuffer(data)) continue;
      const entry = find3dModelZipEntry(openZip(data));
      if (entry && !entry.dir) raw = rawDescriptionOf(entry.read('string'));
    } catch (_) {
      continue;
    }
    const texts = raw ? boostTexts(raw) : [];
    if (!texts.length) continue;
    const description = withoutBoostTexts(row.description, texts);
    if (description === row.description) continue;
    save.run(description || null, row.id);
    changed += 1;
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(BOOST_KEY, '1');
  if (changed) console.log(`[3MF] Took MakerWorld's Boost Me box out of ${changed} model description(s).`);
  return changed;
}

// Helper function to extract metadata from a 3MF file
async function extract3MFMetadata(filePath) {
  try {
    // Check if this is a zip entry
    const pathInfo = parseZipPath(filePath);
    let actualFilePath = filePath;
    let shouldCleanup = false;

    if (pathInfo.isZipEntry && isMacOsResourceForkEntry(pathInfo.entryPath)) {
      return null;
    }

    if (pathInfo.isZipEntry) {
      // Extract to temp file first
      try {
        actualFilePath = await extractModelFromZip(pathInfo.zipPath, pathInfo.entryPath);
        shouldCleanup = true;
      } catch (error) {
        console.error('Error extracting zip entry for 3MF metadata:', error);
        return null;
      }
    }

    // Check if file exists
    if (!fs.existsSync(actualFilePath)) {
      console.error('File does not exist:', actualFilePath);
      return null;
    }

    const data = await fs.promises.readFile(actualFilePath);
    if (!isLikelyValidZipBuffer(data)) {
      return null;
    }

    // A 3MF file is a zip
    let contents;
    try {
      contents = openZip(data);
    } catch (zipError) {
      return null;
    }

    const modelXmlFile = find3dModelZipEntry(contents);

    if (modelXmlFile && !modelXmlFile.dir) {
      const xmlContent = modelXmlFile.read('string');
      const parsedMetadata = parse3MFModelXML(xmlContent);

      // Clean up temp file if needed
      if (shouldCleanup && actualFilePath !== filePath) {
        try {
          await fs.promises.unlink(actualFilePath);
        } catch (cleanupError) {
          console.error('Error cleaning up temp file:', cleanupError);
        }
      }

      return parsedMetadata;
    } else {
      // Clean up temp file if needed
      if (shouldCleanup && actualFilePath !== filePath) {
        try {
          await fs.promises.unlink(actualFilePath);
        } catch (cleanupError) {
          console.error('Error cleaning up temp file:', cleanupError);
        }
      }
      return null;
    }
  } catch (error) {
    console.error('Error extracting 3MF metadata:', error);
    return null;
  }
}

module.exports = {
  cleanDescriptionText,
  extract3MFMetadata,
  filter3MFMetadataBySettings,
  parse3MFModelXML,
  rawDescriptionOf,
  removeBoostText,
  upgradeDescriptions
};
