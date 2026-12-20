'use strict';

/**
 * A file name as sites and browsers may spell it (fork: ebrodeur/JusttPrint). Printables lists
 * "Heavy Duty Clip - 240813.stl", but its download in a browser is
 * "heavy-duty-clip-240813.stl": both become "heavy-duty-clip-240813.stl". Accents are dropped,
 * case is ignored, and every run of other characters is one "-". A name with no Latin letters or
 * digits, or with letters outside Latin (MakerWorld's Chinese names), is kept as it is, lowercased.
 * @param {string} name
 */
function fileKey(name) {
  const plain = String(name || '')
    .normalize('NFC')
    .toLowerCase();
  const dot = plain.lastIndexOf('.');
  const stem = dot > 0 ? plain.slice(0, dot) : plain;
  const ext = dot > 0 ? plain.slice(dot) : '';
  const latin = stem.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  // Letters outside Latin (Chinese, Cyrillic…) would vanish from the key: the name stays as it is.
  if (!/^[\x00-\x7f]*$/.test(latin)) return plain;
  const slug = latin.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug ? `${slug}${ext}` : plain;
}

module.exports = { fileKey };
