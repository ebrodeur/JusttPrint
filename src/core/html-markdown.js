'use strict';

/**
 * A model site's description HTML → Markdown, so it keeps its paragraphs, headings, lists, links
 * and bold or italic text. The Markdown is shown by the web UI's renderer (src/web/notes/markdown.ts),
 * which escapes everything and allows only http, https and mailto links: no HTML from a site ever
 * reaches the page. Pictures and embedded players are left out (the gallery and the Video fold
 * show them). Text without tags is kept as it is, with its line breaks.
 */

const MAX_CHARS = 50000;

/** MakerWorld's tip box in a description (`<boostme><boosttitle>Boost Me</boosttitle>…`). */
const BOOST_BOX = /<boostme\b[\s\S]*?<\/boostme>/gi;

const decodeEntities = (text) =>
  String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(Number(dec)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

function safeCodePoint(code) {
  try {
    return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
  } catch (_) {
    return '';
  }
}

/** Entities encoded more than once (a 3MF's Description: `&amp;lt;p&amp;gt;`) back to their HTML. */
function decodeLayers(text) {
  let value = String(text || '');
  for (let i = 0; i < 4 && /&(amp|lt|gt|quot|#\d+|#x[0-9a-f]+);/i.test(value); i++) {
    const next = decodeEntities(value);
    if (next === value) break;
    value = next;
    if (/<[a-z][^>]*>/i.test(value)) break;
  }
  return value;
}

const hasTags = (text) => /<\/?(p|div|br|h[1-6]|ul|ol|li|a|strong|b|em|i|span|figure|img|table|blockquote)\b[^>]*>/i.test(text);

/** Inline text of a fragment: tags out, entities decoded, white space as single spaces. */
const inlineText = (html) =>
  decodeEntities(String(html || '').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();

function linkMarkdown(href, inner) {
  const label = inlineText(inner);
  const url = decodeEntities(href).trim();
  if (!/^(https?:|mailto:)/i.test(url)) return label;
  if (!label || label === url) return url;
  return `[${label.replace(/[[\]]/g, '')}](${url.replace(/[()\s]/g, encodeURIComponent)})`;
}

function emphasis(mark, inner) {
  const text = inner.replace(/\s+/g, ' ');
  const trimmed = text.trim();
  if (!trimmed || /<(p|div|h[1-6]|li|ul|ol)\b/i.test(inner)) return inner;
  const lead = /^\s/.test(text) ? ' ' : '';
  const tail = /\s$/.test(text) ? ' ' : '';
  return `${lead}${mark}${trimmed}${mark}${tail}`;
}

/** Number the items of each ordered list, then mark every other item as a bullet. */
function listItems(html) {
  return (
    html
      // A paragraph inside an item is the item's text.
      .replace(/<li\b[^>]*>\s*<p\b[^>]*>/gi, '<li>')
      .replace(/<\/p>\s*<\/li>/gi, '</li>')
      .replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_, inner) => {
        let n = 0;
        return `\n\n${inner.replace(/<li\b[^>]*>/gi, () => `\n${(n += 1)}. `)}\n\n`;
      })
      .replace(/<li\b[^>]*>/gi, '\n- ')
  );
}

/** HTML (or plain text) → Markdown, at most `max` characters. */
function htmlToMarkdown(input, { max = MAX_CHARS } = {}) {
  const source = decodeLayers(input);
  if (!source.trim()) return '';
  if (!hasTags(source)) {
    return source
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, max);
  }
  let html = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|noscript|svg|video|audio)\b[\s\S]*?<\/\1>/gi, '')
    // MakerWorld's "Boost Me" tip box: the site's button, not part of the model's description.
    .replace(BOOST_BOX, '')
    // White space in HTML is not layout: line breaks come from the tags.
    .replace(/\s+/g, ' ');
  html = html
    .replace(/<a\b[^>]*?\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => linkMarkdown(href, inner))
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, inner) => emphasis('**', inner))
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, inner) => emphasis('*', inner))
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => {
      const text = inlineText(inner);
      return text ? `\n\n${'#'.repeat(Math.min(Math.max(Number(level), 2), 4))} ${text}\n\n` : '\n\n';
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\b[^>]*>/gi, '\n\n---\n\n');
  html = listItems(html)
    .replace(/<\/?(p|div|section|article|figure|figcaption|blockquote|table|thead|tbody|ul|ol|header|footer)\b[^>]*>/gi, '\n\n')
    .replace(/<\/li>/gi, '')
    .replace(/<\/(tr|h[1-6])>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  const lines = decodeEntities(html)
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim());
  const out = [];
  for (const line of lines) {
    // An empty item (a list item holding only a picture) is left out.
    if (/^(-|\d+\.)\s*$/.test(line)) continue;
    out.push(line);
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

/**
 * What each Boost Me box in a description's HTML became in descriptions saved by earlier versions,
 * which kept it as text ("Boost MeToss Me a Boost…").
 */
function boostTexts(input) {
  const boxes = decodeLayers(input).match(BOOST_BOX) || [];
  return boxes.map((box) => htmlToMarkdown(`<p>${box.replace(/^<boostme\b[^>]*>|<\/boostme>$/gi, '')}</p>`)).filter(Boolean);
}

/** A saved description without those Boost Me texts (unchanged if it holds none). */
function withoutBoostTexts(description, texts) {
  const text = String(description || '');
  let out = text;
  for (const boost of texts) out = out.split(boost).join('');
  return out === text ? text : out.replace(/\n{3,}/g, '\n\n').trim();
}

module.exports = { htmlToMarkdown, decodeLayers, boostTexts, withoutBoostTexts, BOOST_BOX, MAX_CHARS };
