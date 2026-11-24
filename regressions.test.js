'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('./orbit.js');
const C = O.CONSTANTS, V = O.vectors;
function relative(a, b, tolerance = 1e-9) { assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} versus ${b}`); }
function miss(a, b) { return V.norm(V.sub(a, b)); }
function orbit(e = 0.3, nu = 0.7, i = 0.4) { return { a: 15000000, e, i, raan: 0.6, argPe: 0.9, nu }; }

test('every eccentric orbit sample obeys vis-viva and preserves angular momentum', () => {
  for (const e of [0, 0.1, 0.72, 0.99]) {
    const sampled = O.sampleOrbit(orbit(e), C.MU_EARTH, 101), expected = sampled.state;
    for (const p of sampled.points) {
      relative(V.dot(p.v, p.v) / 2 - C.MU_EARTH / p.radius, -C.MU_EARTH / (2 * expected.semiMajorAxis), 1e-10);
      relative(V.norm(V.cross(p.r, p.v)), expected.hMagnitude, 1e-10);
    }
  }
});
test('sampling honors the initial true anomaly and closes at exactly one period', () => {
  const el = orbit(0.6, 1.3), sampled = O.sampleOrbit(el, C.MU_EARTH, 101), state = O.elementsToState(el);
  assert.ok(miss(sampled.points[0].r, state.r) < 1e-7); assert.ok(miss(sampled.points[0].v, state.v) < 1e-9);
  assert.equal(sampled.points[0].tSec, 0); relative(sampled.points.at(-1).tSec, state.periodSec, 1e-12);
  assert.ok(miss(sampled.points.at(-1).r, state.r) < 1e-6);
});
test('sampling an open orbit fails explicitly', () => {
  assert.throws(() => O.sampleOrbit({ ...orbit(), a: -15000000, e: 1.2 }), RangeError);
});
test('retrograde equatorial circular and eccentric states survive reconstruction', () => {
  for (const e of [0, 0.4]) {
    const s = O.elementsToState(orbit(e, 0.8, Math.PI)), back = O.stateToElements(s.r, s.v), reconstructed = O.elementsToState(back);
    assert.ok(miss(s.r, reconstructed.r) < 1e-6); assert.ok(miss(s.v, reconstructed.v) < 1e-9);
  }
});
test('inclinations near zero and pi use stable angular momentum geometry', () => {
  for (const i of [1e-10, Math.PI - 1e-10]) {
    const s = O.elementsToState(orbit(0, 1.2, i)), back = O.stateToElements(s.r, s.v), reconstructed = O.elementsToState(back);
    assert.ok(miss(s.r, reconstructed.r) < 1e-5); assert.ok(miss(s.v, reconstructed.v) < 1e-8);
  }
});
test('unphysical conics and non finite vectors cannot silently become valid states', () => {
  for (const el of [null, { a: Infinity, e: 0 }, { a: 1000, e: 1 }, { a: 1000, e: 1.2 }, { a: -1000, e: 0.2 }, { a: -1000, e: 2, nu: Math.PI }, { a: 1000, e: 0, i: 4 }]) {
    assert.throws(() => O.elementsToState(el), RangeError);
  }
  for (const mu of [0, -1, Infinity, NaN]) assert.throws(() => O.elementsToState(orbit(), mu), RangeError);
  assert.throws(() => O.stateToElements([7000000, NaN, 0], [0, 7500, 0]), RangeError);
  assert.throws(() => O.stateToElements([7000000, 0], [0, 7500, 0]), RangeError);
});
test('Kepler retains tiny mean anomalies near the elliptic parabolic limit', () => {
  const M = 1e-15, e = 1 - 1e-12, result = O.solveKepler(M, e, 1e-14), E = result.anomaly;
  const stable = (1 - e) * E + e * E ** 3 * (1 / 6 - E ** 2 / 120 + E ** 4 / 5040);
  assert.ok(E > 1e-6); assert.ok(Math.abs(stable - M) / M < 1e-7);
});
test('Kepler handles tiny hyperbolic mean anomalies symmetrically', () => {
  const M = 1e-15, e = 1 + 1e-12, result = O.solveKepler(M, e, 1e-14), H = result.anomaly;
  const stable = (e - 1) * H + e * H ** 3 * (1 / 6 + H ** 2 / 120 + H ** 4 / 5040);
  assert.ok(H > 1e-6); assert.ok(Math.abs(stable - M) / M < 1e-7);
  relative(O.solveKepler(-M, e, 1e-14).anomaly, -H, 1e-13);
});
test('Kepler rejects infinite eccentricity and non finite tolerance', () => {
  assert.throws(() => O.solveKepler(1, Infinity), RangeError); assert.throws(() => O.solveKepler(1, 0.1, Infinity), RangeError);
});
test('Lambert resolves very short transfers at the positive-y boundary', () => {
  const r1 = [7000000, 0, 0], r2 = [0, 8000000, 0];
  for (const seconds of [1, 10, 100]) {
    const lambert = O.solveLambert(r1, r2, seconds); assert.equal(lambert.converged, true);
    const p = O.propagateRK45(r1, lambert.v1, seconds, { relativeTolerance: 1e-11 });
    assert.ok(miss(p.points.at(-1).r, r2) / V.norm(r2) < 1e-7, `seconds=${seconds}`);
  }
});
test('antipodal Hohmann approximation cannot claim convergence at the wrong time', () => {
  const h = O.hohmannTransfer(C.LEO_RADIUS, C.GEO_RADIUS);
  const result = O.solveLambert([C.LEO_RADIUS, 0, 0], [-C.GEO_RADIUS, 0, 0], h.timeOfFlightSec * 1.01);
  assert.equal(result.converged, false); assert.ok(Math.abs(result.residual) > 100);
});
test('antipodal endpoints along the polar axis have a nonzero tangential solution', () => {
  const h = O.hohmannTransfer(C.LEO_RADIUS, C.GEO_RADIUS);
  const result = O.solveLambert([0, 0, C.LEO_RADIUS], [0, 0, -C.GEO_RADIUS], h.timeOfFlightSec);
  assert.equal(result.converged, true); relative(V.norm(result.v1), h.departureTransferSpeed);
});
test('same-direction collinear Lambert endpoints have an explicit geometry error', () => {
  assert.throws(() => O.solveLambert([7000000, 0, 0], [8000000, 0, 0], 1000), RangeError);
});
test('long-way Lambert velocities reach their endpoint under an independent integrator', () => {
  const r1 = [7000000, 0, 0], r2 = [0, 9000000, 0], dt = 8000;
  const lambert = O.solveLambert(r1, r2, dt, C.MU_EARTH, false); assert.equal(lambert.converged, true);
  const p = O.propagateRK45(r1, lambert.v1, dt, { relativeTolerance: 1e-11 });
  assert.ok(miss(p.points.at(-1).r, r2) < 1); assert.ok(V.cross(r1, lambert.v1)[2] < 0);
});
test('failed Lambert cells are masked and cannot become a grid optimum', () => {
  const h = O.hohmannTransfer(C.LEO_RADIUS, C.GEO_RADIUS);
  const g = O.computePorkchopGrid({ preset: 'leo-geo', n1: 0, n2: 0, phase0: Math.PI,
    departureDays: [0, 1], flightDays: [h.timeOfFlightSec / C.DAY * 0.9, h.timeOfFlightSec / C.DAY * 1.1], departureSteps: 2, flightSteps: 2 });
  assert.equal(g.optimal, null); assert.ok(g.cells.every(c => !c.converged && c.totalDv === Infinity));
});
test('porkchop range errors reject zero flight time and reversed windows', () => {
  for (const config of [{ flightDays: [0, 1] }, { departureDays: [2, 1] }, { flightDays: [1, NaN] }]) assert.throws(() => O.computePorkchopGrid(config), RangeError);
});
test('all four 780-cell numerical windows have finite validated optima', () => {
  for (const preset of Object.keys(O.PRESET_WINDOWS)) {
    const g = O.computePorkchopGrid({ preset, departureSteps: 30, flightSteps: 26 });
    assert.equal(g.cells.length, 780); assert.equal(g.optimal.converged, true); assert.ok(g.optimal.departureVelocity.every(Number.isFinite));
    assert.equal(g.minimumTotalDv, Math.min(...g.cells.filter(c => c.converged).map(c => c.totalDv)));
  }
});
test('RK45 closes the high eccentricity Molniya orbit with a controlled error', () => {
  const el = O.PRESETS.find(p => p.id === 'molniya-12h'), s = O.elementsToState(el.elements, el.mu);
  const p = O.propagateRK45(s.r, s.v, s.periodSec, { relativeTolerance: 1e-11, positionTolerance: 0.0001, velocityTolerance: 1e-8 });
  assert.ok(p.maxEnergyDrift < 1e-8); assert.ok(miss(p.points.at(-1).r, s.r) / V.norm(s.r) < 1e-7);
  assert.equal(p.method, 'RK45'); assert.equal(p.points.at(-1).tSec, s.periodSec); assert.ok(p.rejectedSteps > 0);
});
test('the full J2 potential is conserved while the Kepler energy oscillates physically', () => {
  const el = O.PRESETS.find(p => p.id === 'sun-sync-eo1'), s = O.elementsToState(el.elements, el.mu);
  const p = O.propagateRK45(s.r, s.v, s.periodSec, { j2: C.J2_EARTH, relativeTolerance: 1e-11 });
  const spread = Math.max(...p.points.map(p => p.twoBodyEnergy)) - Math.min(...p.points.map(p => p.twoBodyEnergy));
  assert.ok(p.maxEnergyDrift < 1e-8); assert.ok(spread / Math.abs(p.initialEnergy) > 1e-4);
});
test('RK45 propagates backward and accepts a zero duration without artificial steps', () => {
  const s = O.elementsToState(orbit()), forward = O.propagateRK45(s.r, s.v, 2000), last = forward.points.at(-1);
  const back = O.propagateRK45(last.r, last.v, -2000); assert.ok(miss(back.points.at(-1).r, s.r) < 0.1);
  const zero = O.propagateRK45(s.r, s.v, 0); assert.equal(zero.steps, 0); assert.equal(zero.energyDrift, 0);
});
test('RK45 fails explicitly when its step budget or tolerance is invalid', () => {
  const s = O.elementsToState(orbit());
  assert.throws(() => O.propagateRK45(s.r, s.v, 1000, { maxSteps: 1 }), /budget exhausted/);
  assert.throws(() => O.propagateRK45(s.r, s.v, 1000, { relativeTolerance: 0 }), RangeError);
  assert.throws(() => O.propagateRK4(s.r, s.v, 1000, 1.2), RangeError);
  assert.throws(() => O.propagateRK45([0, 0, 0], s.v, 1000), RangeError);
});
test('RK45 energy normalization stays finite for a parabolic initial speed', () => {
  const r = [7000000, 0, 0], v = [0, Math.sqrt(2 * C.MU_EARTH / r[0]), 0];
  const p = O.propagateRK45(r, v, 100); assert.ok(p.points.every(p => Number.isFinite(p.energyDrift)));
});
test('Hohmann lowering labels apsidal speeds and signed burns consistently', () => {
  const h = O.hohmannTransfer(C.GEO_RADIUS, C.LEO_RADIUS);
  assert.ok(h.signedDv1 < 0 && h.signedDv2 < 0); assert.ok(h.transferPeriapsisSpeed > h.transferApoapsisSpeed);
  assert.equal(h.transferPeriapsisSpeed, h.arrivalTransferSpeed);
});
test('bi-elliptic geometry rejects an intermediate apsis below either endpoint', () => {
  assert.throws(() => O.biEllipticTransfer(7000000, 20000000, 10000000), RangeError);
});
test('plane changes normalize periodic angles and reject negative speeds', () => {
  relative(O.combinedPlaneChange(7000, 7000, 3 * Math.PI).dv, 14000);
  assert.throws(() => O.combinedPlaneChange(-1, 1, 0), RangeError);
});
test('stage mass and specific impulse errors are explicit instead of being clamped', () => {
  for (const stage of [{ dryMassKg: -1, propellantMassKg: 1, ispSec: 300 }, { dryMassKg: 1, propellantMassKg: NaN, ispSec: 300 }, { dryMassKg: 1, propellantMassKg: 1, ispSec: 0 }]) {
    assert.throws(() => O.computeStaging([stage], 1000), RangeError);
  }
});
test('GMAT uses a force model, valid local VNB burns and a beginning mission sequence', () => {
  const script = O.exportGmatScript({ elements: { a: 7000000, e: 0 }, burns: [{ dv1: 100 }] });
  assert.ok(script.includes('Create ForceModel OrbitLabForce;')); assert.ok(script.includes('OrbitLabProp.FM = OrbitLabForce;'));
  assert.ok(script.includes('.CoordinateSystem = Local;')); assert.ok(script.includes('.Axes = VNB;')); assert.ok(script.includes('BeginMissionSequence;'));
  assert.ok(!script.includes('NaN')); assert.throws(() => O.exportGmatScript({ spacecraftName: 'bad;name' }), RangeError);
});
test('OEM has one complete metadata block and uses the actual first timestamp', () => {
  const states = [{ tSec: 60, r: [7000000, 0, 0], v: [0, 7500, 0] }, { tSec: 120, r: [7000000, 450000, 0], v: [0, 7500, 0] }];
  const text = O.exportCcsdsOem(states, { epoch: '2026-11-08T00:00:00Z' });
  assert.equal((text.match(/META_START/g) || []).length, 1); assert.ok(text.includes('START_TIME           = 2026-11-08T00:01:00'));
  assert.ok(text.includes('INTERPOLATION_DEGREE = 3'));
  assert.throws(() => O.exportCcsdsOem(states, { objectName: 'bad\nMETA_START' }), RangeError);
});
test('OEM rejects unordered times and invalid epochs', () => {
  const point = { tSec: 0, r: [7000000, 0, 0], v: [0, 7500, 0] };
  assert.throws(() => O.exportCcsdsOem([point, point]), RangeError); assert.throws(() => O.formatEpoch('bad epoch'), RangeError);
});
test('CSV uses the selected gravitational center and export epoch', () => {
  const state = { tSec: 0, r: [C.AU, 0, 0], v: [0, Math.sqrt(C.MU_SUN / C.AU), 0] };
  const row = O.exportTrajectoryCsv([state], { mu: C.MU_SUN, epoch: '2026-11-15T00:00:00Z' }).trim().split('\n')[1].split(',');
  assert.equal(row[0], '2026-11-15T00:00:00.000'); relative(Number(row.at(-1)), -C.MU_SUN / (2 * C.AU));
});
test('OEM metadata STOP_TIME and START_TIME preserve milliseconds to include final state', () => {
  const orbitState = O.elementsToState(orbit());
  const period = 2 * Math.PI * Math.sqrt(Math.pow(orbit().a, 3) / C.MU_EARTH);
  const prop = O.propagateRK45(orbitState.r, orbitState.v, period);
  const oem = O.exportCcsdsOem(prop.points, { epoch: '2026-11-08T00:00:00.000Z' });
  const stopMatch = oem.match(/STOP_TIME\s*=\s*(\S+)/);
  const startMatch = oem.match(/START_TIME\s*=\s*(\S+)/);
  const dataLines = oem.trim().split('\n').filter(line => /^\d{4}-\d{2}-\d{2}T/.test(line));
  assert.equal(startMatch[1], dataLines[0].split(' ')[0]);
  assert.equal(stopMatch[1], dataLines.at(-1).split(' ')[0]);
  assert.match(stopMatch[1], /\.\d{3}$/);
});

test('near-antipodal Lambert solutions close under forward propagation or fail honestly', () => {
  const h = O.hohmannTransfer(C.AU, 1.524 * C.AU);
  for (const dA of [1e-2, 1e-4, 1e-6]) {
    const r1 = [C.AU, 0, 0], r2 = [1.524 * C.AU * Math.cos(Math.PI - dA), 1.524 * C.AU * Math.sin(Math.PI - dA), 0];
    for (const tf of [h.timeOfFlightSec * 0.8, h.timeOfFlightSec, h.timeOfFlightSec * 1.4]) {
      const lambert = O.solveLambert(r1, r2, tf, C.MU_SUN, true);
      if (!lambert.converged) continue;
      const p = O.propagateRK45(r1, lambert.v1, tf, { mu: C.MU_SUN, relativeTolerance: 1e-11 });
      assert.ok(miss(p.points.at(-1).r, r2) / V.norm(r2) < 1e-5, `dA=${dA} tf=${tf} miss=${miss(p.points.at(-1).r, r2)}`);
      assert.ok(lambert.endpointMiss / V.norm(r2) < 1e-5, `endpointMiss ${lambert.endpointMiss}`);
    }
  }
  const r1 = [C.AU, 0, 0], r2 = [1.524 * C.AU * Math.cos(Math.PI - 0.01), 1.524 * C.AU * Math.sin(Math.PI - 0.01), 0];
  const forced = O.solveLambert(r1, r2, h.timeOfFlightSec, C.MU_SUN, true);
  assert.equal(forced.converged, true);
  assert.ok(forced.endpointMiss / V.norm(r2) < 1e-6, `forced endpointMiss ${forced.endpointMiss}`);
});

test('self contained SHA-256 matches the platform digest for edge and unicode inputs', () => {
  const crypto = require('node:crypto');
  const inputs = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(65), 'a'.repeat(200),
    'manifest {"nested": [1, 2]} payload', 'caf\u00e9 \u4e2d\u6587 \ud83d\ude80'];
  for (const s of inputs) {
    assert.equal(O.sha256Hex(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'), `input length ${s.length}`);
  }
});

test('SHA-256 hashes unpaired surrogates as the UTF-8 replacement character', () => {
  const crypto = require('node:crypto');
  const inputs = ['lone\ud800', 'lone\udc00', 'x\ud800y\udc00', '\ud800\ud800', 'edge\udffftail'];
  for (const s of inputs) {
    assert.equal(O.sha256Hex(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'), JSON.stringify(s));
  }
});

test('manifest serialization rejects cyclic structures without stack overflows', () => {
  const cyclic = {}; cyclic.self = cyclic;
  assert.throws(() => O.exportManifestJson({ transfer: cyclic }), /cycles/);
  const shared = { k: 1 };
  assert.equal(O.canonicalJson({ a: shared, b: [shared, shared] }), '{"a":{"k":1},"b":[{"k":1},{"k":1}]}');
});

test('mission manifests are deterministic and self verify their SHA-256 digest', () => {
  const spec = {
    name: 'Digest Check', elements: { a: 7000000, e: 0.1, i: 0.5 },
    transfer: { type: 'hohmann', dv1: 2400, dv2: 1400, totalDv: 3800 },
    window: { preset: 'leo-geo', method: 'lambert', departureDay: 0.3, timeOfFlightDay: 0.22, totalDv: 3857, c3: -2.1e7 },
    propagation: { method: 'RK45', steps: 120, rejectedSteps: 4, maxEnergyDrift: 3e-11, j2: 0 }
  };
  const a = O.exportManifestJson(spec), b = O.exportManifestJson(spec);
  assert.equal(a, b);
  const parsed = JSON.parse(a), claimed = parsed.integrity.payloadSha256;
  assert.match(claimed, /^[0-9a-f]{64}$/);
  delete parsed.integrity;
  assert.equal(O.sha256Hex(O.canonicalJson(parsed)), claimed);
});

test('manifest serialization fails closed on non finite or non plain values', () => {
  assert.throws(() => O.exportManifestJson({ transfer: { dv: NaN } }), RangeError);
  assert.throws(() => O.exportManifestJson({ window: { dv: Infinity } }), RangeError);
  assert.throws(() => O.exportManifestJson({ propagation: { fn: function () { return 1; } } }), RangeError);
  assert.throws(() => O.exportManifestJson({ epoch: 'not a date' }), RangeError);
});

test('the bi-elliptic crossover constant matches the remote apsis break even near 11.9388', () => {
  const r1 = C.LEO_RADIUS;
  const above = O.biEllipticTransfer(r1, 11.94 * r1, 1e7 * r1, C.MU_EARTH);
  const below = O.biEllipticTransfer(r1, 11.9 * r1, 1e7 * r1, C.MU_EARTH);
  assert.ok(above.beatsHohmann); assert.ok(!below.beatsHohmann);
  assert.equal(above.aboveCriticalRatio, true); assert.equal(below.aboveCriticalRatio, false);
  assert.ok(C.CRITICAL_BI_ELLIPTIC_RATIO > 11.93 && C.CRITICAL_BI_ELLIPTIC_RATIO < 11.94);
});

test('J2 secular rates carry the correct sign and vanish at the critical inclination', () => {
  const a = C.R_EARTH + 705000;
  assert.ok(O.j2DriftRates(a, 0.001, 28 * O.RAD).raanDriftDegPerDay < 0);
  assert.ok(O.j2DriftRates(a, 0.001, 116 * O.RAD).raanDriftDegPerDay > 0);
  const critical = O.j2DriftRates(a, 0.001, Math.acos(Math.sqrt(0.2)));
  assert.ok(Math.abs(critical.argPeDriftDegPerDay) < 1e-9, `critical argPe rate ${critical.argPeDriftDegPerDay}`);
  const solved = O.solveSunSyncInclination(a, 0.001);
  relative(solved.raanDriftDegPerDay, C.SUN_SYNC_DRIFT_DEG_PER_DAY, 1e-9);
});

test('RK45 conserves specific angular momentum as well as energy', () => {
  const el = O.PRESETS.find(p => p.id === 'leo-geo-comms'), s = O.elementsToState(el.elements, el.mu);
  const p = O.propagateRK45(s.r, s.v, s.periodSec, { relativeTolerance: 1e-11 });
  const h0 = V.cross(s.r, s.v);
  const worst = Math.max(...p.points.map(pt => V.norm(V.sub(V.cross(pt.r, pt.v), h0)) / V.norm(h0)));
  assert.ok(worst < 1e-9, `angular momentum drift ${worst}`);
});

test('CSV export cells hold only numeric constants and the ISO epoch', () => {
  const s = O.elementsToState(orbit());
  const prop = O.propagateRK45(s.r, s.v, 1200);
  const csv = O.exportTrajectoryCsv(prop.points, { mu: C.MU_EARTH });
  const rows = csv.trim().split('\n');
  assert.equal(rows[0], 'epoch_utc,t_sec,t_day,x_m,y_m,z_m,vx_m_s,vy_m_s,vz_m_s,r_m,v_m_s,specific_energy_j_kg');
  for (const row of rows.slice(1)) {
    const cells = row.split(',');
    assert.match(cells[0], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?$/, 'epoch cell');
    for (const cell of cells.slice(1)) {
      assert.ok(Number.isFinite(Number(cell)) && cell !== '', `non constant cell ${cell}`);
      assert.ok(!/[=+@\t\r\n]/.test(cell), `formula-unsafe cell ${cell}`);
    }
  }
});

test('exporters coerce hostile objects once and emit no injected lines', () => {
  function shapeshifter(benign, hostile) {
    const box = { calls: 0 };
    box.toString = () => (++box.calls === 1 ? benign : hostile);
    return box;
  }
  const single = O.exportGmatScript({ spacecraftName: shapeshifter('Ok', 'Evil;Create Propagator Pwned') });
  assert.ok(single.includes('Create Spacecraft Ok;') && !single.includes('Pwned'), 'only the first coercion may be emitted');
  assert.throws(() => O.exportGmatScript({ spacecraftName: shapeshifter('bad;name', 'stillBad') }), RangeError);
  const safe = O.exportGmatScript({ spacecraftName: shapeshifter('LabSat', 'LabSat;Pwned'), frame: shapeshifter('EarthMJ2000Eq', 'EarthMJ2000Eq;Evil') });
  assert.ok(!safe.includes('Pwned') && !safe.includes('Evil'), 'second coercion must never be emitted');
  const st = { tSec: 0, r: [7000000, 0, 0], v: [0, 7500, 0] };
  const oem = O.exportCcsdsOem([st], { objectName: shapeshifter('LABSAT', 'LABSAT\nINJECTED = 1') });
  assert.ok(!oem.includes('INJECTED'), 'OEM metadata must use the coerced string');
});

test('OEM metadata rejects control characters, bad centers and unknown frames', () => {
  const st = { tSec: 0, r: [7000000, 0, 0], v: [0, 7500, 0] };
  for (const ch of ['\t', '\x0b', '\x0c', '\u2028', '\u2029', '\x00', '\x7f']) {
    assert.throws(() => O.exportCcsdsOem([st], { objectName: 'a' + ch + 'b' }), RangeError, JSON.stringify(ch));
  }
  assert.throws(() => O.exportCcsdsOem([st], { centerName: 'earth' }), RangeError);
  assert.throws(() => O.exportCcsdsOem([st], { refFrame: 'NOT_A_FRAME' }), RangeError);
  const ok = O.exportCcsdsOem([st], { centerName: 'SUN', refFrame: 'EME2000' });
  assert.match(ok, /CENTER_NAME          = SUN/);
});

test('GMAT export fails closed on collisions and negative durations', () => {
  assert.throws(() => O.exportGmatScript({ spacecraftName: 'OrbitLabProp' }), RangeError);
  assert.throws(() => O.exportGmatScript({ burns: [{ id: 'OrbitLabForce', dv1: 1 }] }), RangeError);
  assert.throws(() => O.exportGmatScript({ burns: [{ id: 'X', dv1: 1 }, { id: 'X', dv1: 2 }] }), RangeError);
  assert.throws(() => O.exportGmatScript({ dryMassKg: -1 }), RangeError);
  assert.throws(() => O.exportGmatScript({ propagateSec: -5 }), RangeError);
  const ok = O.exportGmatScript({ burns: [{ id: 'toString', dv1: 1 }] });
  assert.match(ok, /Create ImpulsiveBurn toString;/);
});

test('CSV export fails closed on non finite states and bad inputs', () => {
  const v = [0, 7500, 0];
  assert.throws(() => O.exportTrajectoryCsv([{ tSec: 0, r: [0, 0, 0], v }]), RangeError);
  assert.throws(() => O.exportTrajectoryCsv([{ tSec: 0, r: [7000000, 0, 0], v: [1e308, 1e308, 1e308] }]), RangeError);
  assert.throws(() => O.exportTrajectoryCsv([{ tSec: 'soon', r: [7000000, 0, 0], v }]), RangeError);
  assert.throws(() => O.exportTrajectoryCsv([{ tSec: NaN, r: [7000000, 0, 0], v }]), RangeError);
  assert.throws(() => O.exportTrajectoryCsv(null), RangeError);
  assert.throws(() => O.exportTrajectoryCsv('traj'), RangeError);
  assert.throws(() => O.exportTrajectoryCsv([]), RangeError);
});

test('canonical JSON and SHA-256 fail closed on malformed structures', () => {
  assert.throws(() => O.canonicalJson({ a: [1, , 3] }), RangeError);
  assert.throws(() => O.canonicalJson({ d: new Date(0) }), RangeError);
  assert.throws(() => O.canonicalJson({ m: new Map() }), RangeError);
  assert.throws(() => O.canonicalJson({ n: new Number(5) }), RangeError);
  assert.throws(() => O.sha256Hex(12345), TypeError);
  assert.throws(() => O.formatEpoch(new Date('275760-01-01T00:00:00Z')), RangeError);
  assert.equal(O.formatEpoch(new Date(Date.UTC(500, 0, 1))).slice(0, 5), '0500-');
});

test('Lambert rejects degenerate radii and non positive flight times', () => {
  assert.throws(() => O.solveLambert([0, 0, 0], [8000000, 0, 0], 1000), RangeError);
  assert.throws(() => O.solveLambert([7000000, 0, 0], [8000000, 0, 0], 0), RangeError);
  assert.throws(() => O.solveLambert([7000000, 0, 0], [8000000, 0, 0], -500), RangeError);
  assert.throws(() => O.solveLambert([7000000, 0, 0], [8000000, 0, 0], NaN), RangeError);
  assert.throws(() => O.solveLambert([7000000, 0, 0], [8000000, 0, Infinity], 1000), RangeError);
});

test('extreme eccentricity propagation keeps energy and closes honestly', () => {
  const s = O.elementsToState({ a: 40000000, e: 0.9, i: 0.4, raan: 0.3, argPe: 0.2, nu: 0 });
  const p = O.propagateRK45(s.r, s.v, s.periodSec, { relativeTolerance: 1e-10 });
  assert.ok(p.maxEnergyDrift < 1e-7);
  assert.ok(miss(p.points.at(-1).r, s.r) / V.norm(s.r) < 1e-6);
});

test('a singular start fails closed instead of producing a NaN trajectory', () => {
  assert.throws(() => O.propagateRK45([1, 0, 0], [0, 7000, 0], 100), RangeError);
  assert.throws(() => O.propagateRK4([0, 0, 0], [0, 7000, 0], 100, 10), RangeError);
  assert.throws(() => O.propagateRK45([7000000, 0, 0], [0, NaN, 0], 100), RangeError);
});

test('hyperbolic universal propagation agrees with RK45 on escape states', () => {
  const s = O.elementsToState({ a: -70000000, e: 1.5, i: 0.3, raan: 0.2, argPe: 0.5, nu: 0.1 });
  const p45 = O.propagateRK45(s.r, s.v, 30000, { relativeTolerance: 1e-11 });
  const last = p45.points.at(-1);
  const u = O.keplerPropagateUniversal(s.r, s.v, 30000, C.MU_EARTH);
  assert.ok(u && u.converged, 'universal propagator must converge on an escape arc');
  assert.ok(miss(u.r, last.r) / V.norm(last.r) < 1e-6);
});

test('universal propagation converges on multi revolution high eccentricity arcs', () => {
  const s = O.elementsToState({ a: 4e7, e: 0.999, i: 0.4, raan: 0.3, argPe: 0.2, nu: 0 });
  const r0 = V.norm(s.r), v0 = V.norm(s.v);
  for (let n = 1; n <= 20; n++) {
    const u = O.keplerPropagateUniversal(s.r, s.v, n * s.periodSec, C.MU_EARTH);
    assert.ok(u && u.converged, `null result at ${n} periods`);
    const err = Math.max(miss(u.r, s.r) / r0, miss(u.v, s.v) / v0);
    assert.ok(err < 1e-4, `closure drift ${err} at ${n} periods`);
  }
  assert.equal(O.keplerPropagateUniversal(s.r, s.v, 1.05 * s.periodSec, C.MU_EARTH, true), null,
    'single revolution must still fail honestly beyond one period');
});

test('finite remote apsis crossover differs from the asymptotic critical ratio', () => {
  const b = O.biEllipticTransfer(7000000, 9.1e7, 1.12e8, C.MU_EARTH);
  assert.equal(b.aboveCriticalRatio, true, 'r2/r1 = 13 exceeds the asymptotic ratio');
  assert.equal(b.beatsHohmann, false, 'finite rb crossover sits above the asymptote');
  assert.ok(b.savingsDv < 0);
});

test('GMAT export rejects non finite masses durations and burn components', () => {
  assert.throws(() => O.exportGmatScript({ dryMassKg: NaN }), RangeError);
  assert.throws(() => O.exportGmatScript({ propagateSec: Infinity }), RangeError);
  assert.throws(() => O.exportGmatScript({ burns: [{ dv1: NaN }] }), RangeError);
  assert.throws(() => O.exportGmatScript({ burns: [{ dv2: Infinity }] }), RangeError);
});

test('numeric overrides reject malformed values instead of silently restoring defaults', () => {
  assert.throws(() => O.computePorkchopGrid({ preset: 'leo-geo', mu: NaN, departureSteps: 3, flightSteps: 3 }), RangeError);
  assert.throws(() => O.computePorkchopGrid({ preset: 'leo-geo', departureSteps: NaN }), RangeError);
  assert.throws(() => O.sampleOrbit(orbit(), C.MU_EARTH, NaN), RangeError);
});
