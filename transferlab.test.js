/* OrbitLab transfer laboratory engine tests. Run with: node --test */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const O = require('./orbit.js');
const TL = require('./transferlab.js');
const C = O.CONSTANTS;
const RAD = O.RAD;

function close(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol,
    `${label || 'value'}: expected ${expected}, got ${actual}, tolerance ${tol}`);
}
function relative(actual, expected, tol, label) {
  const err = Math.abs((actual - expected) / (expected || 1));
  assert.ok(err <= tol, `${label || 'value'}: expected ${expected}, got ${actual}, relative error ${err}`);
}

/* ---------------- Vis-viva and energy ---------------- */

test('visVivaSpeed returns circular speed when a = r', () => {
  close(TL.visVivaSpeed(C.LEO_RADIUS, C.LEO_RADIUS), Math.sqrt(C.MU_EARTH / C.LEO_RADIUS), 1e-6);
  close(TL.visVivaSpeed(C.GEO_RADIUS, C.GEO_RADIUS), Math.sqrt(C.MU_EARTH / C.GEO_RADIUS), 1e-6);
});

test('visVivaSpeed satisfies the vis-viva equation on an ellipse', () => {
  const a = 20000000, e = 0.5, mu = C.MU_EARTH;
  for (let i = 0; i <= 12; i++) {
    const nu = Math.PI * i / 12;
    const r = a * (1 - e * e) / (1 + e * Math.cos(nu));
    const v = TL.visVivaSpeed(r, a, mu);
    relative(v * v / 2 - mu / r, -mu / (2 * a), 1e-12, `nu ${nu}`);
  }
});

test('visVivaSpeed periapsis exceeds apoapsis on ellipses', () => {
  const a = 3e7, e = 0.6;
  const rp = a * (1 - e), ra = a * (1 + e);
  assert.ok(TL.visVivaSpeed(rp, a) > TL.visVivaSpeed(ra, a));
});

test('visVivaSpeed supports hyperbolic negative semi-major axis', () => {
  const v = TL.visVivaSpeed(7000000, -50000000);
  const vEsc = Math.sqrt(2 * C.MU_EARTH / 7000000);
  assert.ok(v > vEsc, `hyperbolic speed ${v} should exceed escape ${vEsc}`);
});

test('visVivaSpeed rejects degenerate and non-physical inputs', () => {
  assert.throws(() => TL.visVivaSpeed(0, 1e7), RangeError);
  assert.throws(() => TL.visVivaSpeed(-5, 1e7), RangeError);
  assert.throws(() => TL.visVivaSpeed(1e7, 0), RangeError);
  assert.throws(() => TL.visVivaSpeed(1e7, NaN), RangeError);
  assert.throws(() => TL.visVivaSpeed(7000000, 3400000), RangeError); // 2/r - 1/a <= 0
  assert.throws(() => TL.visVivaSpeed(7000000, 1e7, 0), RangeError);   // mu
});

test('circularSpeed and orbitalPeriodSec reproduce known orbits', () => {
  relative(TL.circularSpeed(C.LEO_RADIUS), 7668.6, 1e-3, 'LEO circular speed');
  relative(TL.orbitalPeriodSec(C.GEO_RADIUS), 86164, 1e-3, 'GEO sidereal day');
  relative(TL.orbitalPeriodSec(C.LEO_RADIUS), 5549, 3e-3, 'LEO ~92.5 min');
});

test('Kepler third law T^2/a^3 equals 4 pi^2 / mu', () => {
  const ref = 4 * Math.PI * Math.PI / C.MU_EARTH;
  [C.LEO_RADIUS, 1.5e7, C.GEO_RADIUS, C.MOON_ORBIT_RADIUS].forEach(a => {
    const T = TL.orbitalPeriodSec(a);
    relative(T * T / (a * a * a), ref, 1e-12, `a=${a}`);
  });
});

test('specificEnergy and energyForSemiMajorAxis agree everywhere sampled', () => {
  const a = 4e7, e = 0.3, mu = C.MU_SUN;
  const expected = TL.energyForSemiMajorAxis(a, mu);
  for (let i = 0; i <= 20; i++) {
    const nu = 2 * Math.PI * i / 21;
    const r = a * (1 - e * e) / (1 + e * Math.cos(nu));
    const v = TL.visVivaSpeed(r, a, mu);
    relative(TL.specificEnergy(r, v, mu), expected, 1e-12, `nu ${nu}`);
  }
});

/* ---------------- Normalized transfer curves ---------------- */

test('hohmannNormalized is zero at ratio 1 and matches engine transfers', () => {
  close(TL.hohmannNormalized(1), 0, 1e-12);
  const R = C.GEO_RADIUS / C.LEO_RADIUS;
  const t = O.hohmannTransfer(C.LEO_RADIUS, C.GEO_RADIUS, C.MU_EARTH);
  relative(TL.hohmannNormalized(R), t.totalDv / Math.sqrt(C.MU_EARTH / C.LEO_RADIUS), 1e-12);
});

test('hohmannNormalized rises to a peak near 15.58 then relaxes to sqrt(2)-1', () => {
  let prev = -Infinity;
  for (let R = 1.01; R <= 14; R += 0.31) {
    const v = TL.hohmannNormalized(R);
    assert.ok(v >= prev - 1e-12, `dip before peak at ${R}: ${v} < ${prev}`);
    prev = v;
  }
  // The peak sits near R = 15.58, the classical "bi-elliptic always wins" bound.
  let peak = 0, peakR = 0;
  for (let R = 10; R <= 25; R += 0.05) {
    const v = TL.hohmannNormalized(R);
    if (v > peak) { peak = v; peakR = R; }
  }
  assert.ok(peakR > 14 && peakR < 17, `peak at ${peakR}`);
  // Far out, the normalized cost relaxes toward the parabolic limit sqrt(2)-1.
  close(TL.hohmannNormalized(1e6), Math.SQRT2 - 1, 1e-3, 'asymptote');
});

test('biParabolicNormalized matches the closed form and decreases to sqrt(2)-1', () => {
  [1, 6.2207, 11.9388, 25, 100].forEach(R => {
    relative(TL.biParabolicNormalized(R), (Math.SQRT2 - 1) * (1 + 1 / Math.sqrt(R)), 1e-12, `R=${R}`);
  });
  let prev = Infinity;
  for (let R = 1.5; R <= 60; R += 2.3) {
    const v = TL.biParabolicNormalized(R);
    assert.ok(v <= prev + 1e-12, `rise at ${R}`);
    assert.ok(v > Math.SQRT2 - 1, `below asymptote at ${R}`);
    prev = v;
  }
});

test('biEllipticNormalized degenerates to Hohmann at alpha = 1', () => {
  [1.05, 1.5, 3, 6.22, 11.94, 20, 40].forEach(R => {
    close(TL.biEllipticNormalized(R, 1), TL.hohmannNormalized(R), 1e-12, `R=${R}`);
  });
});

test('biEllipticNormalized rejects invalid arguments', () => {
  assert.throws(() => TL.biEllipticNormalized(0.5, 2), RangeError);
  assert.throws(() => TL.biEllipticNormalized(5, 0.5), RangeError);
  assert.throws(() => TL.biEllipticNormalized(NaN, 2), RangeError);
});

test('normalizedMargin sign flips across the 11.94 crossover', () => {
  assert.ok(TL.normalizedMargin(6) > 0, 'Hohmann should win at 6');
  assert.ok(TL.normalizedMargin(11) > 0, 'Hohmann should win at 11');
  assert.ok(TL.normalizedMargin(12) < 0, 'bi-parabolic should win at 12');
  assert.ok(TL.normalizedMargin(25) < 0, 'bi-parabolic should win at 25');
});

test('findCrossoverRatio converges to the classical 11.938766', () => {
  const root = TL.findCrossoverRatio();
  close(root, 11.938766, 1e-4, 'crossover');
  assert.ok(Math.abs(TL.normalizedMargin(root)) < 1e-9, 'residual at root');
  close(root, C.CRITICAL_BI_ELLIPTIC_RATIO, 1e-4, 'constant agreement');
});

test('crossoverForAlpha approaches the asymptote and sits above it', () => {
  assert.equal(TL.crossoverForAlpha(1), null, 'alpha=1 is identical to Hohmann');
  const a2 = TL.crossoverForAlpha(2);
  const a10 = TL.crossoverForAlpha(10);
  const aBig = TL.crossoverForAlpha(1e6);
  assert.ok(a2 > C.CRITICAL_BI_ELLIPTIC_RATIO, `alpha=2 gave ${a2}`);
  assert.ok(a10 > C.CRITICAL_BI_ELLIPTIC_RATIO, `alpha=10 gave ${a10}`);
  assert.ok(aBig > C.CRITICAL_BI_ELLIPTIC_RATIO && aBig < 11.9390, `limit gave ${aBig}`);
  assert.ok(a2 > a10, 'larger rb lowers the crossover');
  // Any alpha > 1 wins eventually (classical ~15.58 boundary for alpha near 1)
  const nearOne = TL.crossoverForAlpha(1.01);
  assert.ok(nearOne > 15 && nearOne < 16.5, `alpha=1.01 gave ${nearOne}`);
});

test('transferCurve returns aligned, sorted samples with working alpha modes', () => {
  const c = TL.transferCurve({ ratioMin: 2, ratioMax: 20, samples: 50, alpha: 3 });
  assert.equal(c.ratios.length, 50);
  assert.equal(c.hohmann.length, 50);
  assert.equal(c.biElliptic.length, 50);
  close(c.ratios[0], 2, 1e-12); close(c.ratios[49], 20, 1e-12);
  for (let i = 1; i < 50; i++) assert.ok(c.ratios[i] > c.ratios[i - 1], 'ratios not sorted');
  for (let i = 0; i < 50; i++) {
    relative(c.hohmann[i], TL.hohmannNormalized(c.ratios[i]), 1e-12);
    relative(c.biElliptic[i], TL.biEllipticNormalized(c.ratios[i], 3), 1e-12);
    relative(c.biParabolic[i], TL.biParabolicNormalized(c.ratios[i]), 1e-12);
  }
  close(c.crossover, 11.938766, 1e-4);
  const noAlpha = TL.transferCurve({ ratioMin: 2, ratioMax: 4, samples: 5 });
  assert.ok(noAlpha.biElliptic.every(v => v === null), 'alpha=null should skip the finite curve');
  assert.throws(() => TL.transferCurve({ ratioMin: 5, ratioMax: 2 }), RangeError);
});

test('normalized curves are scale free in mu and r1', () => {
  const R = 7.5;
  const direct = TL.hohmannNormalized(R);
  for (const mu of [C.MU_EARTH, C.MU_SUN, C.MU_MOON]) {
    const t = O.hohmannTransfer(1e7, 1e7 * R, mu);
    relative(t.totalDv / Math.sqrt(mu / 1e7), direct, 1e-12, `mu=${mu}`);
  }
});

/* ---------------- Physical transfer analyses ---------------- */

test('hohmannAnalysis reproduces LEO-GEO numbers and structure', () => {
  const h = TL.hohmannAnalysis(C.LEO_RADIUS, C.GEO_RADIUS);
  const ref = O.hohmannTransfer(C.LEO_RADIUS, C.GEO_RADIUS, C.MU_EARTH);
  close(h.dv1, 2397.470, 1e-2, 'dv1');
  close(h.dv2, 1456.487, 1e-2, 'dv2');
  close(h.totalDv, 3853.957, 1e-2, 'total');
  close(h.timeOfFlightSec, ref.timeOfFlightSec, 1e-6, 'tof');
  relative(h.normalizedTotalDv, h.totalDv / h.circularSpeed1, 1e-12);
  assert.equal(h.burns.length, 2);
  assert.equal(h.burns[0].atRadius, C.LEO_RADIUS);
});

test('biEllipticAnalysis matches the engine burn budget', () => {
  const b = TL.biEllipticAnalysis(C.LEO_RADIUS, 15 * C.LEO_RADIUS, 50 * C.LEO_RADIUS);
  const ref = O.biEllipticTransfer(C.LEO_RADIUS, 15 * C.LEO_RADIUS, 50 * C.LEO_RADIUS, C.MU_EARTH);
  close(b.dv1 + b.dv2 + b.dv3, b.totalDv, 1e-9, 'sum');
  close(b.totalDv, ref.totalDv, 1e-9, 'engine agreement');
  assert.equal(b.beatsHohmann, true);
  assert.ok(b.savingsDv > 44 && b.savingsDv < 46, `savings ${b.savingsDv}`);
  assert.equal(b.burns.length, 3);
});

test('biParabolicAnalysis uses the limit formula with zero middle burn', () => {
  const p = TL.biParabolicAnalysis(C.LEO_RADIUS, 20 * C.LEO_RADIUS);
  const v1 = Math.sqrt(C.MU_EARTH / C.LEO_RADIUS);
  relative(p.totalDv, (Math.SQRT2 - 1) * (v1 + Math.sqrt(C.MU_EARTH / (20 * C.LEO_RADIUS))), 1e-12);
  assert.equal(p.dv2, 0);
  assert.equal(p.timeOfFlightSec, Infinity);
  assert.equal(p.beatsHohmann, true);
  assert.equal(TL.biParabolicAnalysis(C.LEO_RADIUS, 6 * C.LEO_RADIUS).beatsHohmann, false);
});

test('compareTransfers reports winner, margin and finite crossover', () => {
  const cmp = TL.compareTransfers(C.LEO_RADIUS, 15 * C.LEO_RADIUS, 50 * C.LEO_RADIUS);
  assert.equal(cmp.winner, 'bi-elliptic');
  close(cmp.marginDv, Math.abs(cmp.hohmann.totalDv - cmp.biElliptic.totalDv), 1e-9);
  close(cmp.ratio, 15, 1e-12);
  assert.ok(cmp.finiteCrossoverRatio > 11.938766);
  const low = TL.compareTransfers(C.LEO_RADIUS, C.GEO_RADIUS, 2 * C.GEO_RADIUS);
  assert.equal(low.winner, 'hohmann');
});

/* ---------------- Plane change and rocket equation ---------------- */

test('planeChangeDv follows 2 v sin(di/2)', () => {
  const v = 7668.6;
  close(TL.planeChangeDv(v, 0), 0, 1e-12);
  close(TL.planeChangeDv(v, 60 * RAD), v, 1e-6, '60 deg = v');
  close(TL.planeChangeDv(v, 180 * RAD), 2 * v, 1e-6, '180 deg = 2v');
  close(TL.planeChangeDv(v, -60 * RAD), v, 1e-6, 'symmetric');
  assert.throws(() => TL.planeChangeDv(-1, 1), RangeError);
});

test('Tsiolkovsky mass ratio and propellant fraction identities', () => {
  const dv = 3000, isp = 322;
  const mr = TL.tsiolkovskyMassRatio(dv, isp);
  relative(Math.log(mr), dv / (isp * C.G0), 1e-12, 'exp identity');
  close(TL.propellantFraction(dv, isp), 1 - 1 / mr, 1e-15, 'fraction');
  close(TL.tsiolkovskyMassRatio(isp * C.G0 * Math.LN2, isp), 2, 1e-12, 'ln2 MR=2');
  close(TL.propellantFraction(0, isp), 0, 1e-15, 'zero dv');
});

test('Tsiolkovsky monotonicity in dv and Isp', () => {
  for (const isp of [250, 322, 450, 4500]) {
    assert.ok(TL.propellantFraction(4000, isp) > TL.propellantFraction(3000, isp), `dv at isp ${isp}`);
  }
  for (const dv of [500, 3000, 9000]) {
    assert.ok(TL.propellantFraction(dv, 450) < TL.propellantFraction(dv, 320), `isp at dv ${dv}`);
  }
});

test('propellantMassKg scales with payload and achievableDv inverts', () => {
  const dv = 2000, isp = 322;
  relative(TL.propellantMassKg(dv, isp, 2000), 2 * TL.propellantMassKg(dv, isp, 1000), 1e-12);
  const mr = TL.tsiolkovskyMassRatio(dv, isp);
  relative(TL.achievableDv(isp, mr), dv, 1e-12, 'inverse');
  assert.throws(() => TL.propellantMassKg(dv, isp, 0), RangeError);
  assert.throws(() => TL.tsiolkovskyMassRatio(dv, 0), RangeError);
});

/* ---------------- Geometry ---------------- */

test('ellipseSpec produces correct ellipse parameters', () => {
  const e = TL.ellipseSpec(1e7, 4e7);
  close(e.semiMajorAxis, 2.5e7, 1e-6);
  close(e.eccentricity, 0.6, 1e-12);
  close(e.centerOffset, 1.5e7, 1e-6);
  close(e.semiMinorAxis, Math.sqrt(4e14), 1e-2);
  const circle = TL.ellipseSpec(1e7, 1e7);
  close(circle.eccentricity, 0, 1e-15);
});

test('transferGeometry includes bi-elliptic legs only when rb reaches beyond both orbits', () => {
  const g = TL.transferGeometry(1e7, 4e7, 8e7);
  assert.ok(g.hohmann && g.biEllipticLeg1 && g.biEllipticLeg2);
  close(g.biEllipticLeg1.apoapsis, 8e7, 1e-6);
  const none = TL.transferGeometry(1e7, 4e7);
  assert.equal(none.biEllipticLeg1, undefined);
  assert.throws(() => TL.transferGeometry(1e7, -4e7), RangeError);
});

/* ---------------- Mission profiles ---------------- */

test('five mission profiles exist with unique ids and positive geometry', () => {
  assert.equal(TL.MISSION_PROFILES.length, 5);
  const ids = new Set();
  TL.MISSION_PROFILES.forEach(p => {
    assert.ok(!ids.has(p.id), `dup ${p.id}`); ids.add(p.id);
    assert.ok(p.r1 > 0 && p.r2 > p.r1 && p.rb >= p.r2, p.id);
    assert.ok(p.mu > 0 && p.ispSec > 0, p.id);
    assert.ok(p.name && p.note, p.id);
  });
  assert.equal(TL.profileById('leo-geo').id, 'leo-geo');
  assert.equal(TL.profileById('missing'), null);
});

test('LEO-GEO profile: Hohmann wins below the crossover', () => {
  const a = TL.analyzeMission(TL.profileById('leo-geo'));
  assert.equal(a.winner, 'hohmann');
  close(a.comparison.hohmann.totalDv, 3853.957, 1e-2);
  assert.ok(a.ratio > 6 && a.ratio < 6.5);
  assert.ok(a.comparison.finiteCrossoverRatio > 11.938766);
});

test('LEO-ISS profile: tiny 20 km raise stays Hohmann', () => {
  const a = TL.analyzeMission(TL.profileById('leo-iss'));
  assert.equal(a.winner, 'hohmann');
  assert.ok(a.comparison.hohmann.totalDv < 50, `dv ${a.comparison.hohmann.totalDv}`);
  close(a.ratio, (C.R_EARTH + 420000) / C.LEO_RADIUS, 1e-9);
});

test('LEO-Lunar profile: ratio 56.7 makes bi-elliptic cheaper', () => {
  const a = TL.analyzeMission(TL.profileById('leo-lunar'));
  assert.equal(a.winner, 'bi-elliptic');
  assert.ok(a.ratio > 50, `ratio ${a.ratio}`);
  assert.ok(a.comparison.biElliptic.totalDv < a.comparison.hohmann.totalDv);
  assert.ok(a.comparison.biElliptic.timeOfFlightSec > a.comparison.hohmann.timeOfFlightSec);
});

test('Earth-Mars profile: heliocentric Hohmann near 5.6 km/s', () => {
  const a = TL.analyzeMission(TL.profileById('earth-mars'));
  assert.equal(a.winner, 'hohmann');
  relative(a.comparison.hohmann.totalDv, 5596.0, 5e-4, 'total dv');
  relative(a.comparison.hohmann.timeOfFlightSec / C.DAY, 259, 0.02, 'tof days');
  assert.ok(a.planeChangeDv > 900 && a.planeChangeDv < 1000, `plane ${a.planeChangeDv}`);
  assert.ok(a.combinedDepartureBurnDv < a.planeChangeSplitDv, 'combined should beat split');
});

test('ratio-15 profile: bi-elliptic wins past the crossover', () => {
  const a = TL.analyzeMission(TL.profileById('ratio-15'));
  assert.equal(a.winner, 'bi-elliptic');
  assert.ok(a.ratio > 11.938766);
  close(a.comparison.hohmann.totalDv, 4112.02, 0.05, 'hohmann');
  close(a.comparison.biElliptic.totalDv, 4067.47, 0.05, 'bi-elliptic');
});

test('compareMissions analyzes all five presets', () => {
  const all = TL.compareMissions();
  assert.equal(all.length, 5);
  all.forEach(a => {
    assert.ok(a.comparison && a.propellant && isFinite(a.bestTotalDv), a.id);
    assert.ok(['hohmann', 'bi-elliptic'].includes(a.winner), a.id);
  });
  assert.deepEqual(all.map(a => a.winner), ['hohmann', 'hohmann', 'bi-elliptic', 'hohmann', 'bi-elliptic']);
});

test('analyzeMission validates custom specs and inputs', () => {
  const a = TL.analyzeMission({ r1: 1e7, r2: 2e7, rb: 6e7, mu: C.MU_EARTH });
  assert.equal(a.id, 'custom');
  assert.equal(a.winner, 'hohmann');
  assert.throws(() => TL.analyzeMission({ r1: 2e7, r2: 1e7 }), RangeError);
  assert.throws(() => TL.analyzeMission({ r1: 1e7, r2: 2e7, rb: 1.5e7 }), RangeError);
  assert.throws(() => TL.analyzeMission({ r1: 1e7, r2: 2e7, ispSec: 0 }), RangeError);
});

/* ---------------- CSV safety ---------------- */

test('csvCell escapes spreadsheet formula injection prefixes', () => {
  ['=1+1', '+SUM(A1)', '-2+3', '@cmd', ' =9', '\t=1'].forEach(s => {
    const out = TL.csvCell(s);
    assert.ok(out.startsWith('"\''), `${s} -> ${out}`);
    assert.ok(out.endsWith('"'), out);
  });
});

test('csvCell doubles quotes and wraps separators', () => {
  assert.equal(TL.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(TL.csvCell('a,b'), '"a,b"');
  assert.equal(TL.csvCell('x\ny'), '"x\ny"');
  assert.equal(TL.csvCell('x\ry'), '"x\ry"');
  assert.equal(TL.csvCell('plain'), 'plain');
  assert.equal(TL.csvCell(42.5), '42.5');
  assert.equal(TL.csvCell(''), '');
  assert.equal(TL.csvCell('déjà vu'), 'déjà vu');
});

test('csvTable emits CRLF lines and escaped rows', () => {
  const out = TL.csvTable(['h1', 'h2'], [['a', 'b'], ['=x', 'c,d']]);
  assert.ok(out.endsWith('\r\n'));
  const lines = out.split('\r\n');
  assert.equal(lines[0], 'h1,h2');
  assert.equal(lines[1], 'a,b');
  assert.ok(lines[2].startsWith('"\''), lines[2]);
});

/* ---------------- Audit exports ---------------- */

test('exportAuditJson round-trips through verifyAuditJson', () => {
  const a = TL.analyzeMission(TL.profileById('leo-geo'));
  const text = TL.exportAuditJson(a);
  const doc = JSON.parse(text);
  assert.equal(doc.integrity.algorithm, 'SHA-256');
  assert.equal(doc.integrity.kind, 'unkeyed tamper-detection digest');
  assert.match(doc.integrity.payloadSha256, /^[0-9a-f]{64}$/);
  const res = TL.verifyAuditJson(text);
  assert.equal(res.ok, true);
  assert.equal(res.expected, doc.integrity.payloadSha256);
});

test('exportAuditJson is deterministic and honest about the model', () => {
  const a = TL.analyzeMission(TL.profileById('ratio-15'));
  assert.equal(TL.exportAuditJson(a), TL.exportAuditJson(a));
  const doc = JSON.parse(TL.exportAuditJson(a));
  assert.match(doc.audit.model.idealization, /impulsive burns/);
  assert.match(doc.audit.model.excluded, /J2/);
  assert.match(doc.audit.model.excluded, /third-body/);
  assert.match(doc.audit.model.digestNote, /unkeyed/);
  assert.match(doc.audit.model.crossoverNote, /11\.94/);
});

test('verifyAuditJson detects single-digit tampering and malformed input', () => {
  const a = TL.analyzeMission(TL.profileById('leo-iss'));
  const text = TL.exportAuditJson(a);
  const i = text.indexOf('"totalDvMps":');
  const tampered = text.slice(0, i + 15) + (text[i + 15] === '9' ? '8' : '9') + text.slice(i + 16);
  assert.equal(TL.verifyAuditJson(tampered).ok, false);
  assert.equal(TL.verifyAuditJson('not json').ok, false);
  assert.equal(TL.verifyAuditJson('{"a":1}').ok, false);
  assert.equal(TL.verifyAuditJson('{"audit":{},"integrity":{}}').ok, false);
  assert.throws(() => TL.verifyAuditJson(42), TypeError);
});

test('audit CSV embeds the same digest as the JSON payload', () => {
  const a = TL.analyzeMission(TL.profileById('earth-mars'));
  const csv = TL.exportAuditCsv(a);
  const payload = TL.auditPayload(a);
  const digest = TL.digestPayload(payload);
  assert.ok(csv.includes(digest), 'digest row missing');
  assert.ok(csv.startsWith('metric,value,unit'));
  assert.ok(csv.includes('hohmann_total_dv_mps'));
  assert.ok(csv.includes('bielliptic_dv3_mps'));
  assert.ok(csv.includes('crossover_ratio_biparabolic'));
});

test('audit Markdown is honest, labeled and digested', () => {
  const a = TL.analyzeMission(TL.profileById('leo-lunar'));
  const md = TL.exportAuditMarkdown(a);
  assert.match(md, /# OrbitLab Transfer Audit: LEO to Lunar Transfer/);
  assert.match(md, /unkeyed SHA-256 tamper-detection digest, not a signature/);
  assert.match(md, /patched-conic idealization/);
  assert.match(md, /11\.94/);
  assert.match(md, /\| Burn 3 dv/);
  const digest = TL.digestPayload(TL.auditPayload(a));
  assert.ok(md.includes(digest), 'digest line missing');
});

test('auditRows covers the required mission fields', () => {
  const a = TL.analyzeMission(TL.profileById('leo-geo'));
  const keys = TL.auditRows(a).map(r => r[0]);
  ['mission', 'radius_ratio', 'hohmann_total_dv_mps', 'bielliptic_total_dv_mps',
   'biparabolic_total_dv_mps', 'winner', 'propellant_fraction', 'mass_ratio'].forEach(k => {
    assert.ok(keys.includes(k), `missing ${k}`);
  });
});

/* ---------------- Bookmark codec ---------------- */

test('bookmark encode produces the canonical #orb= form', () => {
  assert.equal(TL.encodeBookmark({ m: 'leo-geo', r: 6.22, b: 2, i: 28.5, s: 322 }),
    '#orb=v1|m:leo-geo|r:6.22|b:2|i:28.5|s:322');
  assert.equal(TL.encodeBookmark({ m: 'custom' }), '#orb=v1|m:custom');
  assert.equal(TL.encodeBookmark({}), '#orb=v1|m:leo-geo');
});

test('bookmark round-trips every mission profile', () => {
  TL.MISSION_PROFILES.forEach(p => {
    const enc = TL.encodeBookmark({ m: p.id, r: p.r2 / p.r1, b: p.rb / p.r2, i: p.deltaIDeg, s: p.ispSec });
    const dec = TL.decodeBookmark(enc);
    assert.ok(dec, p.id);
    assert.equal(dec.m, p.id);
    relative(dec.r, p.r2 / p.r1, 1e-5);
  });
});

test('bookmark decoder rejects malformed, duplicate and out-of-range hashes', () => {
  const bad = ['#orb=', '#orb=v1', '#orb=v2|m:leo-geo', '#orb=v1|m:', '#orb=v1|m:BAD',
    '#orb=v1|m:has space', '#orb=v1|x:1', '#orb=v1|m:leo-geo|m:leo-iss', '#orb=v1|r:0',
    '#orb=v1|r:101', '#orb=v1|r:abc', '#orb=v1|b:0.5', '#orb=v1|i:200', '#orb=v1|s:20',
    '#orb=v1|r:6.2|', '#other=v1|m:leo-geo', '', '#orb', '#orb=v1|m:leo-geo;drop'];
  bad.forEach(h => assert.equal(TL.decodeBookmark(h), null, h));
});

test('bookmark decoder accepts boundary values', () => {
  const ok = TL.decodeBookmark('#orb=v1|m:leo-geo|r:1|b:1000|i:180|s:10000');
  assert.ok(ok); assert.equal(ok.r, 1); assert.equal(ok.s, 10000);
  const partial = TL.decodeBookmark('#orb=v1|r:5');
  assert.ok(partial && partial.r === 5 && partial.m === undefined);
});

test('bookmark encoder throws on bad state instead of emitting junk', () => {
  assert.throws(() => TL.encodeBookmark({ m: 'bad id' }), RangeError);
  assert.throws(() => TL.encodeBookmark({ r: NaN }), RangeError);
  assert.throws(() => TL.encodeBookmark({ r: 500 }), RangeError);
  assert.throws(() => TL.encodeBookmark(null), TypeError);
});

/* ---------------- Self tests and KAT ---------------- */

test('selfTests returns a passing battery with required coverage', () => {
  const results = TL.selfTests();
  assert.ok(results.length >= 10, `only ${results.length} self tests`);
  results.forEach(r => {
    assert.equal(r.passed, true, `${r.id}: ${r.detail}`);
    assert.ok(r.id && r.name && typeof r.detail === 'string', r.id);
  });
  const ids = results.map(r => r.id);
  ['vis-viva', 'kepler-third', 'crossover', 'tsiolkovsky', 'csv-escape', 'tamper', 'sha256', 'bookmark'].forEach(id => {
    assert.ok(ids.includes(id), `self test ${id} missing`);
  });
});

test('SHA-256 implementation matches node:crypto on varied inputs', () => {
  const msgs = ['', 'a', 'abc', 'OrbitLab', 'The quick brown fox', 'ünïcodé ✓',
    'a'.repeat(100000), JSON.stringify({ k: [1, 2, 3], z: 'Ω' }), '\u0000\u0001binary'];
  msgs.forEach(m => {
    assert.equal(O.sha256Hex(m), crypto.createHash('sha256').update(m, 'utf8').digest('hex'),
      `len ${m.length}`);
  });
});

test('SHA256_KATS table agrees with node:crypto', () => {
  TL.SHA256_KATS.forEach(k => {
    assert.equal(O.sha256Hex(k.msg), crypto.createHash('sha256').update(k.msg, 'utf8').digest('hex'), k.msg);
    assert.equal(O.sha256Hex(k.msg), k.hex, k.msg);
  });
});

/* ---------------- Parameterized coverage ---------------- */

[1.5, 2.5, 4, 6.22, 9, 11.938765, 15, 18, 21.5, 25].forEach(R => {
  test(`normalized transfer trio is finite and consistent at R=${R}`, () => {
    const h = TL.hohmannNormalized(R), p = TL.biParabolicNormalized(R), b = TL.biEllipticNormalized(R, 2);
    [h, p, b].forEach((v, i) => assert.ok(Number.isFinite(v) && v > 0, `curve ${i} at ${R} = ${v}`));
    // The finite-apsis curve converges to the bi-parabolic limit as rb -> infinity.
    relative(TL.biEllipticNormalized(R, 1e9), p, 1e-3, `limit at ${R}`);
  });
});

[0.2, 0.35, 0.5, 0.72, 0.85].forEach(e => {
  test(`vis-viva energy is conserved on ellipse e=${e}`, () => {
    const a = 2.5e7;
    const expected = TL.energyForSemiMajorAxis(a);
    for (let i = 0; i <= 10; i++) {
      const nu = Math.PI * i / 10;
      const r = a * (1 - e * e) / (1 + e * Math.cos(nu));
      const v = TL.visVivaSpeed(r, a);
      relative(TL.specificEnergy(r, v), expected, 1e-12, `e=${e} nu=${nu}`);
    }
  });
});

[[1, 'equal orbits'], [3, 'below crossover'], [11.938766, 'at crossover'], [20, 'above crossover'], [50, 'deep above']].forEach(([R, label]) => {
  test(`margin sign is correct at R=${R} (${label})`, () => {
    const m = TL.normalizedMargin(R);
    if (R < 11.938765) assert.ok(m >= 0, `margin ${m} at ${R}`);
    else assert.ok(m <= 0, `margin ${m} at ${R}`);
  });
});

TL.MISSION_PROFILES.forEach(p => {
  test(`profile ${p.id} analysis agrees with direct engine calls`, () => {
    const a = TL.analyzeMission(p);
    const h = O.hohmannTransfer(p.r1, p.r2, p.mu);
    const b = O.biEllipticTransfer(p.r1, p.r2, p.rb, p.mu);
    close(a.comparison.hohmann.totalDv, h.totalDv, 1e-9, 'hohmann');
    close(a.comparison.biElliptic.totalDv, b.totalDv, 1e-9, 'bielliptic');
    assert.equal(a.winner, b.totalDv < h.totalDv ? 'bi-elliptic' : 'hohmann');
    close(a.planeChangeDv, 2 * Math.sqrt(p.mu / p.r1) * Math.sin(p.deltaIDeg * RAD / 2), 1e-6, 'plane');
  });

  test(`profile ${p.id} exports a verifying audit bundle`, () => {
    const a = TL.analyzeMission(p);
    const res = TL.verifyAuditJson(TL.exportAuditJson(a));
    assert.equal(res.ok, true, `${p.id} verify`);
    const csv = TL.exportAuditCsv(a);
    assert.ok(csv.includes(TL.digestPayload(TL.auditPayload(a))), `${p.id} csv digest`);
    const md = TL.exportAuditMarkdown(a);
    assert.ok(md.includes('# OrbitLab Transfer Audit'), `${p.id} md title`);
  });
});

[[15, 0.2610524], [30, 0.5176381], [60, 1], [90, 1.41421356], [180, 2]].forEach(([deg, factor]) => {
  test(`plane change at ${deg} deg costs ${factor} v`, () => {
    const v = 8123.4;
    relative(TL.planeChangeDv(v, deg * RAD), factor * v, 1e-6);
  });
});

[220, 322, 450, 4500].forEach(isp => {
  test(`Tsiolkovsky invariants hold at Isp=${isp}`, () => {
    const dv = 2500;
    const mr = TL.tsiolkovskyMassRatio(dv, isp);
    relative(TL.achievableDv(isp, mr), dv, 1e-12);
    relative(TL.propellantFraction(dv, isp), 1 - Math.exp(-dv / (isp * C.G0)), 1e-12);
    assert.ok(TL.propellantMassKg(dv, isp, 1000) > 0);
  });
});

[['empty', ''], ['single char', 'a'], ['space', ' '], ['newline inside', 'a\nb'],
 ['formula equals', '=E1+1'], ['formula plus', '+12'], ['formula minus', '-3'], ['formula at', '@x'],
 ['quoted', '"quoted"'], ['comma', 'x,y'], ['unicode', 'λ=4'], ['long', 'z'.repeat(500)]].forEach(([label, cell]) => {
  test(`csvCell handles ${label}`, () => {
    const out = TL.csvCell(cell);
    assert.equal(typeof out, 'string');
    if (/^[\t ]*[=+\-@]/.test(cell)) assert.ok(out.startsWith('"\''), `${label}: ${out.slice(0, 20)}`);
    if (/[",\n\r]/.test(cell)) assert.ok(out.startsWith('"') && out.endsWith('"'), `${label}: ${out.slice(0, 30)}`);
    // Round trip shape: unwrapping restores the content (formulas gain a leading quote).
    const unwrapped = out.startsWith('"') ? out.slice(1, -1).replace(/""/g, '"') : out;
    const expectedCell = /^[\t ]*[=+\-@]/.test(cell) ? "'" + cell : cell;
    assert.equal(unwrapped, expectedCell);
  });
});

[['#orb=v1|m:leo-geo|', 'trailing pipe'], ['#orb=v1||m:leo-geo', 'empty pair'],
 ['#orb=v1|m:leo_geo', 'underscore id'], ['#orb=v1|m:LEO-GEO', 'uppercase id'],
 ['#orb=v1|r:1e5', 'exponent rejected by charset'], ['#orb=v1|r:6.2;s:322', 'semicolon'],
 ['#orb=v1|r:-5', 'negative ratio'], ['#orb=v1|i:NaN', 'NaN text'],
 ['#orb=v1|b:2|b:3', 'duplicate b'], ['#orb=v1|m:' + 'a'.repeat(40), 'overlong id']].forEach(([hash, label]) => {
  test(`bookmark decoder rejects ${label}`, () => {
    assert.equal(TL.decodeBookmark(hash), null);
  });
});

[[1, 2, 7], [2, 4, 50], [4, 5, 3]].forEach(([min, max, samples]) => {
  test(`transferCurve honors range ${min}-${max} with ${samples} samples`, () => {
    const c = TL.transferCurve({ ratioMin: min, ratioMax: max, samples: samples });
    assert.equal(c.ratios.length, samples);
    close(c.ratios[0], min, 1e-12);
    close(c.ratios[samples - 1], max, 1e-12);
  });
});

['vis-viva', 'kepler-third', 'crossover', 'tsiolkovsky', 'alpha-identity', 'plane-change',
 'csv-escape', 'tamper', 'sha256', 'bookmark', 'audit-determinism', 'scale-free'].forEach(id => {
  test(`self-test battery includes and passes ${id}`, () => {
    const r = TL.selfTests().find(x => x.id === id);
    assert.ok(r, `missing ${id}`);
    assert.equal(r.passed, true, r.detail);
  });
});

test('audit payload excludes timestamps and secrets by design', () => {
  const payload = TL.auditPayload(TL.analyzeMission(TL.profileById('leo-geo')));
  const text = O.canonicalJson(payload);
  assert.ok(!/epochUtc|\d{4}-\d{2}-\d{2}T|\btoken\b|\bsecret\b|\bpassword\b/i.test(text),
    'payload must stay deterministic and clean');
});

test('audit exports for a custom mission label it custom', () => {
  const a = TL.analyzeMission({ r1: 1e7, r2: 3e7, rb: 9e7, deltaIDeg: 12, ispSec: 310 });
  const doc = JSON.parse(TL.exportAuditJson(a));
  assert.equal(doc.audit.mission.id, 'custom');
  relative(doc.audit.mission.radiusRatio, 3, 1e-12);
});

test('planeChangeDv normalizes periodic angles instead of returning negative cost', () => {
  const v = 7700;
  close(TL.planeChangeDv(v, 450 * RAD), Math.SQRT2 * v, 1e-6, '450 deg equals 90 deg');
  close(TL.planeChangeDv(v, -450 * RAD), Math.SQRT2 * v, 1e-6, '-450 deg equals 90 deg');
  close(TL.planeChangeDv(v, 720 * RAD), 0, 1e-9, '720 deg is no net plane change');
});

test('transferCurve rejects malformed sample counts instead of hanging or returning empty curves', () => {
  assert.throws(() => TL.transferCurve({ samples: NaN }), RangeError);
  assert.throws(() => TL.transferCurve({ samples: Infinity }), RangeError);
  assert.throws(() => TL.transferCurve({ samples: 1.5 }), RangeError);
});

test('ellipseSpec and specificEnergy reject malformed physical inputs', () => {
  assert.throws(() => TL.ellipseSpec(0, 2), RangeError);
  assert.throws(() => TL.ellipseSpec(NaN, 2), RangeError);
  assert.throws(() => TL.specificEnergy(7000000, -1), RangeError);
});

test('verifyAuditJson rejects structurally valid JSON that is not an orbitlab audit', () => {
  const emptyDigest = TL.digestPayload({});
  const text = JSON.stringify({ audit: {}, integrity: { payloadSha256: emptyDigest } });
  assert.equal(TL.verifyAuditJson(text).ok, false);
});

test('csvCell neutralizes formulas behind invisible Unicode and preserves negative numbers', () => {
  for (const input of ['\u200b=1+1', '\u00a0+2', ' =3', '\u061c@sum', '\tx']) {
    const escaped = TL.csvCell(input);
    const first = escaped.charAt(0) === '"' ? escaped.charAt(1) : escaped.charAt(0);
    assert.equal(first, "'", input);
  }
  assert.equal(TL.csvCell(-2), '-2');
});
