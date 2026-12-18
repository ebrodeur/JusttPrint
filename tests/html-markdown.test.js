'use strict';

// A site's description HTML kept as Markdown (src/core/html-markdown.js), and a 3MF's encoded one.

const assert = require('assert');
const { htmlToMarkdown } = require('../src/core/html-markdown');

function main() {
  assert.strictEqual(
    htmlToMarkdown('<h2>Updates</h2><p>Intro &amp; more</p><ul><li><p><strong>18/04/26:</strong> v4.0</p></li><li>Two</li></ul><ol><li>a</li><li>b</li></ol>'),
    '## Updates\n\nIntro & more\n\n- **18/04/26:** v4.0\n- Two\n\n1. a\n2. b'
  );
  // Links keep their address; only http, https and mailto become links.
  assert.strictEqual(
    htmlToMarkdown('<p>See <a href="https://x.test/a">the guide</a> or <a href="javascript:alert(1)">this</a>.</p>'),
    'See [the guide](https://x.test/a) or this.'
  );
  // Line breaks, pictures and scripts.
  assert.strictEqual(
    htmlToMarkdown('<p>One<br>Two</p><figure><img src="x.png"></figure><script>alert(1)</script><p><em> it </em>end</p>'),
    'One\nTwo\n\n*it* end'
  );
  // A 3MF's Description: entity-encoded twice.
  assert.strictEqual(
    htmlToMarkdown('&amp;lt;p&amp;gt;Hello &amp;lt;b&amp;gt;world&amp;lt;/b&amp;gt;&amp;lt;/p&amp;gt;&amp;lt;p&amp;gt;Two&amp;lt;/p&amp;gt;'),
    'Hello **world**\n\nTwo'
  );
  // Text without tags keeps its lines.
  assert.strictEqual(htmlToMarkdown('Line one\nline two\n\n\n\nPara'), 'Line one\nline two\n\nPara');
  assert.strictEqual(htmlToMarkdown(''), '');
  assert.strictEqual(htmlToMarkdown('<p>' + 'x'.repeat(100) + '</p>', { max: 10 }).length, 10);
  console.log('html-markdown tests passed');
}

main();
