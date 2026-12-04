'use strict';
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const root = __dirname;
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === '.git') return [];
    const file = path.join(dir, entry.name); return entry.isDirectory() ? files(file) : [file];
  });
}
const paths = files(root);
/* PNG pixels are compressed binary, so the attribution scan reads only the text chunks embedded in a PNG. */
function pngTextOf(buf) {
  let text = '';
  const inflate = data => { try { return require('node:zlib').inflateSync(data); } catch { return data; } };
  for (let offset = 8; offset + 12 <= buf.length;) {
    const length = buf.readUInt32BE(offset), type = buf.toString('latin1', offset + 4, offset + 8);
    const body = buf.subarray(offset + 8, offset + 8 + length), keywordEnd = body.indexOf(0);
    if (type === 'tEXt') text += body.toString('latin1') + '\n';
    if (type === 'zTXt') text += inflate(body.subarray(keywordEnd + 2)).toString('latin1') + '\n';
    if (type === 'iTXt') {
      const start = body.indexOf(0, body.indexOf(0, keywordEnd + 3) + 1) + 1;
      text += (body[keywordEnd + 1] ? inflate(body.subarray(start)) : body.subarray(start)).toString('latin1') + '\n';
    }
    offset += length + 12;
  }
  return text;
}
const textOf = file => file.endsWith('.png') ? pngTextOf(fs.readFileSync(file)) : fs.readFileSync(file, 'utf8');
test('all repository text uses ordinary hyphens and contains no private contact strings', () => {
  for (const file of paths) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/[\u2013\u2014]/u.test(text), path.relative(root, file));
    assert.ok(!/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text), path.relative(root, file));
  }
});
test('repository text has no restricted attribution terms or credential prefixes', () => {
  const words = [[65,73], [76,76,77], [71,80,84], [67,108,97,117,100,101], [79,112,101,110,65,73], [67,104,97,116,71,80,84]].map(v => new RegExp('\\b' + String.fromCharCode(...v) + '\\b', 'i'));
  const prefixes = [[115,107,45], [116,115,107,101,121,45], [103,104,112,95], [65,73,122,97]].map(v => String.fromCharCode(...v));
  for (const file of paths) {
    const text = textOf(file);
    assert.ok(!words.some(re => re.test(text)), path.relative(root, file));
    assert.ok(!prefixes.some(prefix => text.includes(prefix)), path.relative(root, file));
  }
});
test('the PNG exception still reads plain and compressed text chunks', () => {
  const zlib = require('node:zlib'), planted = String.fromCharCode(67, 114, 101, 100, 105, 116, 115, 32) + String.fromCharCode(65, 73);
  const term = new RegExp('\\b' + String.fromCharCode(65, 73) + '\\b', 'i');
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); return out; };
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), keyword = Buffer.from('Comment\0', 'latin1');
  const plain = pngTextOf(Buffer.concat([signature, chunk('tEXt', Buffer.concat([keyword, Buffer.from(planted)]))]));
  const zipped = pngTextOf(Buffer.concat([signature, chunk('zTXt', Buffer.concat([keyword, Buffer.from([0]), zlib.deflateSync(Buffer.from(planted))]))]));
  const international = pngTextOf(Buffer.concat([signature, chunk('iTXt', Buffer.concat([keyword, Buffer.from([1, 0, 0, 0]), zlib.deflateSync(Buffer.from(planted))]))]));
  for (const text of [plain, zipped, international]) assert.ok(term.test(text), 'planted text chunk was not read');
  assert.ok(!term.test(pngTextOf(Buffer.concat([signature, chunk('IDAT', zlib.deflateSync(Buffer.from(planted)))]))), 'pixel data must not be read as text');
});
test('browser entry point has only local dependency files and unique identifiers', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]); assert.equal(new Set(ids).size, ids.length);
  for (const [, src] of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)) {
    assert.ok(!/^(?:https?:)?\/\//.test(src)); assert.ok(fs.existsSync(path.join(root, src)), src);
  }
});
test('index.html enforces a restrictive content security policy', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const match = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(match, 'CSP meta tag missing');
  for (const directive of ["default-src 'none'", "script-src 'self'", "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) {
    assert.ok(match[1].includes(directive), `CSP missing ${directive}`);
  }
});
test('shipped scripts avoid markup injection sinks and global single key shortcuts', () => {
  for (const name of ['app.js', 'orbit.js', 'lab.js', 'transferlab.js']) {
    const src = fs.readFileSync(path.join(root, name), 'utf8');
    for (const sink of ['.innerHTML', '.outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
      assert.ok(!src.includes(sink), `${name} uses ${sink}`);
    }
    assert.ok(!/(doc|document|window)\.addEventListener\(['"]keydown['"]/.test(src),
      `${name} binds a document level keydown handler (WCAG 2.1.4)`);
    assert.ok(!/key\s*(?:===|!==)\s*'[a-zA-Z0-9]'/.test(src),
      `${name} dispatches on a single character key (WCAG 2.1.4)`);
  }
});

test('social preview is a 1200x630 PNG and every README screenshot ships', () => {
  const preview = fs.readFileSync(path.join(root, 'docs', 'og-preview.png'));
  assert.equal(preview.subarray(1, 4).toString('latin1'), 'PNG');
  assert.equal(preview.readUInt32BE(16), 1200); assert.equal(preview.readUInt32BE(20), 630);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const tag of ['<meta property="og:image" content="https://aariv.xyz/orbitlab/docs/og-preview.png">',
    '<meta name="twitter:image" content="https://aariv.xyz/orbitlab/docs/og-preview.png">',
    '<meta name="twitter:card" content="summary_large_image">']) assert.ok(html.includes(tag), tag);
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const images = [...new Set([...readme.matchAll(/\]\((docs\/[\w.-]+\.png)\)/g)].map(match => match[1]))];
  assert.ok(images.length >= 3, 'README should embed at least three screenshots');
  for (const image of images) assert.ok(fs.existsSync(path.join(root, image)), image);
});
