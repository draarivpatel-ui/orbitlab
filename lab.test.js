/* OrbitLab transfer laboratory DOM tests. Boots the real index.html + scripts. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./tests/dom-harness.cjs');

function app(options) { return boot(__dirname, ['orbit.js', 'transferlab.js', 'app.js', 'lab.js'], options); }
function hit(svg) { return svg.querySelectorAll('.mark-hit').at(-1); }
function metricText(h) { return h.node('lab-metrics').textContent; }
function verdictText(h) { return h.node('lab-verdict').textContent; }
function slider(h, id, value) { const n = h.node(id); n.value = String(value); h.event(n, 'input'); }

/* ---------------- Boot and structure ---------------- */

test('lab boots with zero errors and all lab ids present', () => {
  const h = app();
  assert.equal(h.errors.length, 0, h.errors.join('; '));
  ['lab-mission', 'lab-ratio', 'lab-ratio-out', 'lab-alpha', 'lab-alpha-out', 'lab-incl', 'lab-incl-out',
   'lab-isp', 'lab-isp-out', 'lab-verdict', 'lab-metrics', 'lab-burn-table', 'lab-geometry-svg',
   'lab-geometry-legend', 'lab-geometry-tooltip', 'lab-geometry-readout', 'lab-chart-svg',
   'lab-chart-legend', 'lab-chart-tooltip', 'lab-chart-inspector', 'lab-curve-table',
   'lab-export-json', 'lab-export-csv', 'lab-export-md', 'lab-verify-export', 'lab-tamper-demo',
   'lab-digest-out', 'lab-bookmark', 'lab-bookmark-out', 'lab-run-tests', 'lab-test-list'].forEach(id => {
    assert.ok(h.node(id), `missing #${id}`);
  });
});

test('lab mission select offers custom plus the five profiles', () => {
  const h = app();
  const opts = h.node('lab-mission').children.map(o => o.value);
  assert.deepEqual(opts, ['custom', 'leo-geo', 'leo-iss', 'leo-lunar', 'earth-mars', 'ratio-15']);
});

test('initial verdict shows Hohmann winning for LEO-GEO', () => {
  const h = app();
  assert.match(verdictText(h), /Hohmann wins/);
  assert.match(verdictText(h), /323/);
  assert.match(verdictText(h), /11\.94/);
});

test('metrics strip shows eight comparator quantities', () => {
  const h = app();
  assert.equal(h.node('lab-metrics').children.length, 8);
  assert.match(metricText(h), /Hohmann total dv/);
  assert.match(metricText(h), /Propellant fraction/);
});

test('burn table lists both strategies with a winner row', () => {
  const h = app();
  const rows = h.node('lab-burn-table').querySelectorAll('tr');
  assert.equal(rows.length, 7);
  assert.match(rows[1].textContent, /Hohmann burn 1/);
  assert.match(rows[3].textContent, /Bi-elliptic burn 1/);
  assert.match(rows[6].textContent, /Winner total/);
});

test('chart draws three curves plus the 11.94 crossover marker', () => {
  const h = app();
  const svg = h.node('lab-chart-svg');
  assert.equal(svg.querySelectorAll('path.curve').length, 3);
  assert.equal(svg.querySelectorAll('.crossover-line').length, 1);
  assert.match(svg.querySelector('.crossover-label').textContent, /11\.94/);
  assert.match(h.node('lab-chart-inspector').textContent, /Hohmann/);
});

test('crossover marker sits at the physics position inside the plot', () => {
  const h = app();
  const line = h.node('lab-chart-svg').querySelector('.crossover-line');
  const x = Number(line.getAttribute('x1'));
  // x0=58, x1=736, ratio 11.9388 in [1.5, 25]
  const expected = 58 + (11.938765 - 1.5) / 23.5 * 678;
  assert.ok(Math.abs(x - expected) < 1, `marker at ${x}, expected ${expected}`);
});

test('geometry panel draws orbits, transfer arcs and burn markers', () => {
  const h = app();
  const svg = h.node('lab-geometry-svg');
  assert.ok(svg.querySelectorAll('.orbit-ring').length >= 2);
  assert.equal(svg.querySelectorAll('.transfer-arc').length, 3);
  assert.equal(svg.querySelectorAll('.burn-dot').length, 4);
  assert.equal(h.node('lab-geometry-legend').children.length, 4);
  assert.match(h.node('lab-geometry-readout').textContent, /r1 = /);
});

test('every lab SVG value stays finite across all panels', () => {
  const h = app();
  ['lab-chart-svg', 'lab-geometry-svg'].forEach(id => {
    for (const node of h.node(id).querySelectorAll('path, circle, line, rect, text')) {
      for (const value of Object.values(node.attributes)) {
        assert.ok(!/NaN|Infinity/.test(String(value)), `${id}: ${value}`);
      }
    }
  });
});

/* ---------------- Mission switching ---------------- */

[['leo-geo', /Hohmann wins/], ['leo-iss', /Hohmann wins/], ['leo-lunar', /Bi-elliptic wins/],
 ['earth-mars', /Hohmann wins/], ['ratio-15', /Bi-elliptic wins/]].forEach(([id, pattern]) => {
  test(`selecting ${id} reports the correct transfer winner`, () => {
    const h = app();
    const sel = h.node('lab-mission');
    sel.value = id;
    h.event(sel, 'change');
    assert.match(verdictText(h), pattern);
    assert.equal(h.node('lab-mission').value, id);
  });
});

test('LEO-Lunar selection shows its deep ratio and long flight time', () => {
  const h = app();
  const sel = h.node('lab-mission'); sel.value = 'leo-lunar'; h.event(sel, 'change');
  assert.match(verdictText(h), /Ratio 56/);
  assert.match(metricText(h), /months|days/);
});

test('Earth-Mars selection prices its 1.85 degree plane change', () => {
  const h = app();
  const sel = h.node('lab-mission'); sel.value = 'earth-mars'; h.event(sel, 'change');
  assert.match(metricText(h), /Plane change 1\.9 deg/);
  assert.match(metricText(h), /961/);
});

test('mission change re-points the ratio slider and cursor', () => {
  const h = app();
  const sel = h.node('lab-mission'); sel.value = 'ratio-15'; h.event(sel, 'change');
  assert.equal(h.node('lab-ratio-out').textContent, '15.00');
  assert.equal(h.node('lab-alpha-out').textContent, '3.33 x r2');
});

/* ---------------- Controls ---------------- */

test('moving the ratio slider switches to a custom mission', () => {
  const h = app();
  slider(h, 'lab-ratio', 15);
  assert.equal(h.node('lab-mission').value, 'custom');
  assert.match(verdictText(h), /Ratio 15\.000/);
  assert.equal(h.node('lab-ratio-out').textContent, '15.00');
});

test('a custom ratio of 15 at alpha 2 picks bi-elliptic (crossover 13.87)', () => {
  const h = app();
  slider(h, 'lab-ratio', 15);
  assert.match(verdictText(h), /Bi-elliptic wins/);
  assert.match(verdictText(h), /13\.8/);
});

test('alpha = 1 makes bi-elliptic identical to Hohmann', () => {
  const h = app();
  slider(h, 'lab-alpha', 1);
  assert.match(verdictText(h), /Hohmann wins by 0\.0 m\/s/);
});

test('alpha slider updates the legend label and the curve', () => {
  const h = app();
  slider(h, 'lab-alpha', 5);
  assert.match(h.node('lab-chart-legend').textContent, /rb = 5\.00 r2/);
  assert.equal(h.node('lab-alpha-out').textContent, '5.00 x r2');
});

test('inclination slider prices the plane change in metrics', () => {
  const h = app();
  assert.match(metricText(h), /Plane change 0\.0 deg/);
  slider(h, 'lab-incl', 28);
  assert.match(metricText(h), /Plane change 28\.0 deg/);
  assert.ok(!/Plane change 28.0 deg 0\.0/.test(metricText(h)), 'dv should be positive');
});

test('Isp slider moves the mass ratio and propellant fraction', () => {
  const h = app();
  const before = metricText(h);
  slider(h, 'lab-isp', 4500);
  const after = metricText(h);
  assert.notEqual(after, before);
  assert.match(after, /Isp 4,500/);
  assert.match(h.node('lab-isp-out').textContent, /4,500 s/);
});

test('control outputs stay in sync after a bookmark restore', () => {
  const h = app({ hash: '#orb=v1|m:ratio-15|r:15|b:3.333|i:10|s:340' });
  assert.equal(h.node('lab-ratio-out').textContent, '15.00');
  assert.equal(h.node('lab-alpha-out').textContent, '3.33 x r2');
  assert.equal(h.node('lab-incl-out').textContent, '10.0 deg');
  assert.equal(h.node('lab-isp-out').textContent, '340 s');
});

/* ---------------- Chart interaction ---------------- */

test('keyboard arrows move the ratio cursor and update the inspector', () => {
  const h = app();
  const svg = h.node('lab-chart-svg');
  const inspector = h.node('lab-chart-inspector');
  const before = inspector.textContent;
  h.event(svg.querySelector('.mark-hit'), 'keydown', { key: 'ArrowRight' });
  assert.notEqual(inspector.textContent, before);
  assert.match(inspector.textContent, /r2\/r1 = 6\.27/);
});

test('PageUp, Home and End bound the cursor sweep', () => {
  const h = app();
  const hitRect = h.node('lab-chart-svg').querySelector('.mark-hit');
  h.event(hitRect, 'keydown', { key: 'Home' });
  assert.match(h.node('lab-chart-inspector').textContent, /r2\/r1 = 1\.50/);
  h.event(hitRect, 'keydown', { key: 'End' });
  assert.match(h.node('lab-chart-inspector').textContent, /r2\/r1 = 25\.00/);
  h.event(hitRect, 'keydown', { key: 'PageDown' });
  assert.match(h.node('lab-chart-inspector').textContent, /r2\/r1 = 24\.50/);
});

test('cursor commits update the slider aria value', () => {
  const h = app();
  const hitRect = h.node('lab-chart-svg').querySelector('.mark-hit');
  h.event(hitRect, 'keydown', { key: 'ArrowRight' });
  const newHit = h.node('lab-chart-svg').querySelector('.mark-hit');
  assert.equal(newHit.getAttribute('aria-valuenow'), '6.27');
});

test('clicking the chart commits the nearest ratio', () => {
  const h = app();
  const svg = h.node('lab-chart-svg');
  svg._rect = { width: 760, height: 320, left: 0, top: 0 };
  const hitRect = svg.querySelector('.mark-hit');
  const x = 58 + (12 - 1.5) / 23.5 * 678; // ratio 12
  h.event(hitRect, 'click', { clientX: x, clientY: 100 });
  assert.match(h.node('lab-chart-inspector').textContent, /r2\/r1 = 12\.0/);
});

test('hovering the chart shows a three-curve tooltip', () => {
  const h = app();
  const svg = h.node('lab-chart-svg');
  svg._rect = { width: 760, height: 320, left: 0, top: 0 };
  const hitRect = svg.querySelector('.mark-hit');
  h.event(hitRect, 'mousemove', { clientX: 400, clientY: 100 });
  const tip = h.node('lab-chart-tooltip');
  assert.equal(tip.hidden, false);
  assert.match(tip.textContent, /Hohmann/);
  assert.match(tip.textContent, /Bi-parabolic/);
  h.event(h.node('lab-chart-svg').querySelector('.mark-hit'), 'mouseleave');
  assert.equal(tip.hidden, true);
});

test('hovering the geometry panel identifies the nearest orbit ring', () => {
  const h = app();
  const svg = h.node('lab-geometry-svg');
  svg._rect = { width: 440, height: 300, left: 0, top: 0 };
  const hitRect = svg.querySelector('.mark-hit');
  h.event(hitRect, 'mousemove', { clientX: 230, clientY: 154 });
  const tip = h.node('lab-geometry-tooltip');
  assert.equal(tip.hidden, false);
  assert.match(tip.textContent, /orbit|apsis/);
  h.event(svg.querySelector('.mark-hit'), 'mouseleave');
  assert.equal(tip.hidden, true);
});

test('curve table samples the three strategies', () => {
  const h = app();
  const rows = h.node('lab-curve-table').querySelectorAll('tr');
  assert.equal(rows.length, 17);
  assert.match(rows[1].textContent, /1\.50/);
});

/* ---------------- Audit exports ---------------- */

test('audit JSON export downloads a checksummed file', async () => {
  const h = app();
  h.node('lab-export-json').click();
  assert.equal(h.document.downloads.at(-1).name, 'orbitlab-audit-leo-geo.json');
  const text = await [...h.blobs.values()].at(-1).text();
  const doc = JSON.parse(text);
  assert.equal(doc.integrity.algorithm, 'SHA-256');
  assert.match(doc.integrity.payloadSha256, /^[0-9a-f]{64}$/);
  assert.equal(doc.audit.mission.id, 'leo-geo');
});

test('audit CSV export is formula-safe and digested', async () => {
  const h = app();
  h.node('lab-export-csv').click();
  assert.equal(h.document.downloads.at(-1).name, 'orbitlab-audit-leo-geo.csv');
  const text = await [...h.blobs.values()].at(-1).text();
  assert.ok(text.startsWith('metric,value,unit'));
  assert.match(text, /sha256_payload,[0-9a-f]{64}/);
  assert.ok(!/^[=+@-]/m.test(text), 'no formula-leading cells');
});

test('audit Markdown export labels the digest honestly', async () => {
  const h = app();
  h.node('lab-export-md').click();
  assert.equal(h.document.downloads.at(-1).name, 'orbitlab-audit-leo-geo.md');
  const text = await [...h.blobs.values()].at(-1).text();
  assert.match(text, /# OrbitLab Transfer Audit/);
  assert.match(text, /unkeyed SHA-256 tamper-detection digest, not a signature/);
  assert.match(text, /patched-conic idealization/);
});

test('verify button reports state before and after export', () => {
  const h = app();
  h.node('lab-verify-export').click();
  assert.match(h.node('lab-digest-out').textContent, /Nothing exported/);
  h.node('lab-export-json').click();
  h.node('lab-verify-export').click();
  assert.match(h.node('lab-digest-out').textContent, /Digest verified/);
});

test('verify on a CSV export recomputes and matches the embedded digest', () => {
  const h = app();
  h.node('lab-export-csv').click();
  h.node('lab-verify-export').click();
  assert.match(h.node('lab-digest-out').textContent, /embedded and matches/);
});

test('verify detects a stale digest after controls change', () => {
  const h = app();
  h.node('lab-export-csv').click();
  slider(h, 'lab-ratio', 10);
  h.node('lab-verify-export').click();
  assert.match(h.node('lab-digest-out').textContent, /missing or stale/);
});

test('tamper demo proves single-digit detection', () => {
  const h = app();
  h.node('lab-tamper-demo').click();
  assert.match(h.node('lab-digest-out').textContent, /Single-digit edit detected/);
});

test('export filename follows the selected mission', async () => {
  const h = app();
  const sel = h.node('lab-mission'); sel.value = 'earth-mars'; h.event(sel, 'change');
  h.node('lab-export-json').click();
  assert.equal(h.document.downloads.at(-1).name, 'orbitlab-audit-earth-mars.json');
});

test('exported audit JSON verifies against the sandbox engine', async () => {
  const h = app();
  h.node('lab-export-json').click();
  const text = await [...h.blobs.values()].at(-1).text();
  const TL = h.sandbox.OrbitLabTransferLab;
  assert.equal(TL.verifyAuditJson(text).ok, true);
});

/* ---------------- Bookmark ---------------- */

test('bookmark button writes a strict #orb= hash', () => {
  const h = app();
  h.node('lab-bookmark').click();
  assert.match(h.location.hash, /^#orb=v1\|/);
  assert.match(h.node('lab-bookmark-out').textContent, /#orb=v1\|m:leo-geo/);
});

test('written bookmark decodes back to the current state', () => {
  const h = app();
  slider(h, 'lab-incl', 30);
  h.node('lab-bookmark').click();
  const dec = h.sandbox.OrbitLabTransferLab.decodeBookmark(h.location.hash);
  assert.ok(dec);
  assert.equal(dec.i, 30);
});

test('booting with a profile hash applies the mission', () => {
  const h = app({ hash: '#orb=v1|m:earth-mars|r:1.524|b:2|i:1.85|s:322' });
  assert.equal(h.node('lab-mission').value, 'earth-mars');
  assert.match(verdictText(h), /Hohmann wins/);
});

test('booting with an invalid hash falls back to defaults', () => {
  const h = app({ hash: '#orb=v1|m:hacker;drop' });
  assert.equal(h.node('lab-mission').value, 'leo-geo');
  assert.match(verdictText(h), /Hohmann wins/);
});

test('a hashchange event re-applies comparator state', () => {
  const h = app();
  h.location.hash = '#orb=v1|m:leo-lunar|r:56|b:2|i:5|s:322';
  h.event(h.windowEvents, 'hashchange');
  assert.equal(h.node('lab-mission').value, 'leo-lunar');
  assert.match(verdictText(h), /Bi-elliptic wins/);
});

test('custom-state bookmarks select the custom option', () => {
  const h = app({ hash: '#orb=v1|m:custom|r:9|b:4|i:12|s:300' });
  assert.equal(h.node('lab-mission').value, 'custom');
  assert.match(verdictText(h), /Ratio 9\.000/);
});

/* ---------------- Self tests in page ---------------- */

test('Run self-tests renders the full battery as passing rows', () => {
  const h = app();
  h.node('lab-run-tests').click();
  const items = h.node('lab-test-list').children;
  assert.equal(items.length, 13);
  const fails = items.filter(i => i.classList.contains('fail'));
  assert.equal(fails.length, 0, fails.map(i => i.textContent).join(';'));
  assert.match(items.at(-1).textContent, /12\/12/);
});

test('self-test rows carry names, badges and details', () => {
  const h = app();
  h.node('lab-run-tests').click();
  const first = h.node('lab-test-list').children[0];
  assert.equal(first.querySelector('.selftest-badge').textContent, 'PASS');
  assert.ok(first.querySelector('.selftest-name').textContent.length > 3);
  assert.ok(first.querySelector('.selftest-detail').textContent.length > 3);
});

test('running self-tests twice replaces the list cleanly', () => {
  const h = app();
  h.node('lab-run-tests').click();
  h.node('lab-run-tests').click();
  assert.equal(h.node('lab-test-list').children.length, 13);
});

/* ---------------- Cross-module and hygiene ---------------- */

test('lab does not disturb the main console verification strip', () => {
  const h = app();
  assert.equal(h.node('verification-status').textContent, 'Numerical checks passed');
});

test('static lab.js bindings all resolve in the shipped HTML', () => {
  const h = app();
  const source = fs.readFileSync(path.join(__dirname, 'lab.js'), 'utf8');
  for (const [, id] of source.matchAll(/\$\('([^']+)'\)/g)) assert.ok(h.node(id), id);
});

test('a full interaction sweep leaves zero console errors', () => {
  const h = app();
  const sel = h.node('lab-mission');
  ['leo-iss', 'leo-lunar', 'earth-mars', 'ratio-15', 'leo-geo'].forEach(id => {
    sel.value = id; h.event(sel, 'change');
  });
  slider(h, 'lab-ratio', 20); slider(h, 'lab-alpha', 7); slider(h, 'lab-incl', 45); slider(h, 'lab-isp', 900);
  h.node('lab-export-json').click(); h.node('lab-export-csv').click(); h.node('lab-export-md').click();
  h.node('lab-verify-export').click(); h.node('lab-tamper-demo').click(); h.node('lab-bookmark').click();
  h.node('lab-run-tests').click();
  assert.equal(h.errors.length, 0, h.errors.join('; '));
  for (const node of h.node('lab-chart-svg').querySelectorAll('path, circle, line, rect, text')) {
    for (const value of Object.values(node.attributes)) {
      assert.ok(!/NaN|Infinity/.test(String(value)), value);
    }
  }
});
