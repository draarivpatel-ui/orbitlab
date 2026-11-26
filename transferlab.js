/* OrbitLab transfer and propulsion comparator. UMD: requires orbit.js in Node,
 * or the browser global OrbitLab. Exposes OrbitLabTransferLab.
 *
 * Modeling scope: coplanar circular two-body Keplerian orbits and impulsive
 * burns (patched-conic idealization). No J2 oblateness, atmospheric drag,
 * third-body perturbations or finite thrust inside this module.
 */
(function (root, factory) {
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory(require('./orbit.js'));
  } else {
    root.OrbitLabTransferLab = factory(root.OrbitLab);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (O) {
  'use strict';
  if (!O) throw new Error('transferlab.js requires orbit.js.');

  var C = O.CONSTANTS;
  var SQRT2 = Math.SQRT2;
  var RAD = O.RAD;

  function finite(value, name) {
    if (typeof value !== 'number' || !isFinite(value)) throw new RangeError(name + ' must be finite.');
    return value;
  }
  function positive(value, name) {
    finite(value, name);
    if (!(value > 0)) throw new RangeError(name + ' must be positive.');
    return value;
  }
  function muOf(mu) { return positive(mu === undefined ? C.MU_EARTH : mu, 'Gravitational parameter'); }

  /* ---------------- Core two-body relations ---------------- */

  /* Vis-viva speed at radius r on a conic with semi-major axis a. */
  function visVivaSpeed(r, a, mu) {
    mu = muOf(mu);
    positive(r, 'Radius');
    finite(a, 'Semi-major axis');
    if (a === 0) throw new RangeError('Semi-major axis must be non zero.');
    var term = mu * (2 / r - 1 / a);
    if (!(term > 0)) throw new RangeError('Vis-viva speed is undefined for this state.');
    return Math.sqrt(term);
  }

  /* Circular orbit speed sqrt(mu / r). */
  function circularSpeed(r, mu) {
    mu = muOf(mu);
    return Math.sqrt(mu / positive(r, 'Radius'));
  }

  /* Specific orbital energy v^2/2 - mu/r. */
  function specificEnergy(r, v, mu) {
    mu = muOf(mu);
    positive(r, 'Radius');
    finite(v, 'Speed');
    if (v < 0) throw new RangeError('Speed must be non negative.');
    return v * v / 2 - mu / r;
  }

  /* Energy of a closed Keplerian orbit -mu / (2a). */
  function energyForSemiMajorAxis(a, mu) {
    mu = muOf(mu);
    positive(a, 'Semi-major axis');
    return -mu / (2 * a);
  }

  /* Keplerian period 2 pi sqrt(a^3 / mu); elliptic orbits only. */
  function orbitalPeriodSec(a, mu) {
    mu = muOf(mu);
    a = positive(a, 'Semi-major axis');
    return 2 * Math.PI * Math.sqrt(a * a * a / mu);
  }

  /* --------------- Normalized (scale free) transfer costs --------------- */
  /* All speeds normalized by v1 = sqrt(mu / r1); radii normalized by r1.
   * R = r2 / r1, alpha = rb / r2. Raising (R >= 1) geometry assumed. */

  /* Normalized speed at radius x on an ellipse with semi-major axis an. */
  function w(x, an) { return Math.sqrt(Math.max(0, 2 / x - 1 / an)); }

  /* Hohmann total dv / v1 for radius ratio R >= 1. */
  function hohmannNormalized(R) {
    R = positive(R, 'Radius ratio');
    if (R < 1) throw new RangeError('Radius ratio below 1 is an inward transfer; use R >= 1.');
    var at = (1 + R) / 2;
    var dv1 = Math.abs(w(1, at) - 1);
    var dv2 = Math.abs(1 / Math.sqrt(R) - w(R, at));
    return dv1 + dv2;
  }

  /* Bi-parabolic limit (rb -> infinity) total dv / v1: (sqrt(2)-1)(1 + 1/sqrt(R)). */
  function biParabolicNormalized(R) {
    R = positive(R, 'Radius ratio');
    return (SQRT2 - 1) * (1 + 1 / Math.sqrt(R));
  }

  /* Finite bi-elliptic total dv / v1 with remote apsis rb = alpha * r2. */
  function biEllipticNormalized(R, alpha) {
    R = positive(R, 'Radius ratio');
    alpha = positive(alpha, 'Intermediate apsis ratio');
    if (R < 1) throw new RangeError('Radius ratio below 1 is an inward transfer; use R >= 1.');
    if (alpha < 1) throw new RangeError('Intermediate apsis must sit at or beyond r2 (alpha >= 1).');
    var rb = alpha * R;
    var a1 = (1 + rb) / 2, a2 = (R + rb) / 2;
    var dv1 = Math.abs(w(1, a1) - 1);
    var dv2 = Math.abs(w(rb, a2) - w(rb, a1));
    var dv3 = Math.abs(1 / Math.sqrt(R) - w(R, a2));
    return dv1 + dv2 + dv3;
  }

  /* Difference d(R, alpha) = bi-elliptic - Hohmann. Negative means bi-elliptic wins. */
  function normalizedMargin(R, alpha) {
    return alpha === undefined
      ? biParabolicNormalized(R) - hohmannNormalized(R)
      : biEllipticNormalized(R, alpha) - hohmannNormalized(R);
  }

  /* Bracketed bisection root of fn over [lo, hi]. */
  function bisect(fn, lo, hi, tol) {
    var flo = fn(lo), fhi = fn(hi);
    if (flo === 0) return lo;
    if (fhi === 0) return hi;
    if (flo * fhi > 0) return null;
    for (var i = 0; i < 200; i++) {
      var mid = (lo + hi) / 2, fm = fn(mid);
      if (fm === 0 || (hi - lo) <= tol) return mid;
      if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }

  /* Exact rb -> infinity crossover ratio where bi-elliptic starts beating
   * Hohmann (~11.938766, the classical 11.94 value). */
  function findCrossoverRatio() {
    var root = bisect(function (R) { return normalizedMargin(R); }, 1.000001, 100, 1e-12);
    if (root === null) throw new RangeError('Crossover root not bracketed.');
    return root;
  }

  /* First + -> - sign crossing of d(R, alpha) on a log scan; null when the
   * finite remote apsis never beats Hohmann in (1, hi]. */
  function crossoverForAlpha(alpha, hi) {
    alpha = positive(alpha, 'Intermediate apsis ratio');
    hi = hi === undefined ? 1e6 : positive(hi, 'Scan ceiling');
    if (alpha === 1) return null;
    var prevR = 1.0000001, prev = normalizedMargin(prevR, alpha);
    var steps = 400;
    for (var i = 1; i <= steps; i++) {
      var R = Math.exp(Math.log(1.0000001) + (Math.log(hi) - Math.log(1.0000001)) * i / steps);
      var d = normalizedMargin(R, alpha);
      if (prev > 0 && d <= 0) {
        return bisect(function (x) { return normalizedMargin(x, alpha); }, prevR, R, 1e-10);
      }
      prevR = R; prev = d;
    }
    return null;
  }

  /* Sampled curve for the dv/v1 vs r2/r1 chart. */
  function transferCurve(options) {
    options = options || {};
    var ratioMin = options.ratioMin === undefined ? 1.5 : positive(options.ratioMin, 'Ratio minimum');
    var ratioMax = options.ratioMax === undefined ? 25 : positive(options.ratioMax, 'Ratio maximum');
    if (!(ratioMax > ratioMin)) throw new RangeError('Ratio range must increase.');
    var samples = options.samples === undefined ? 200 : options.samples;
    if (!Number.isInteger(samples) || samples < 2 || samples > 10000) {
      throw new RangeError('Transfer curve samples must be an integer from 2 to 10000.');
    }
    var alpha = options.alpha === undefined ? null : positive(options.alpha, 'Intermediate apsis ratio');
    var ratios = [], hohmann = [], biParabolic = [], biElliptic = [];
    for (var i = 0; i < samples; i++) {
      var R = ratioMin + (ratioMax - ratioMin) * i / (samples - 1);
      ratios.push(R);
      hohmann.push(hohmannNormalized(R));
      biParabolic.push(biParabolicNormalized(R));
      biElliptic.push(alpha === null ? null : biEllipticNormalized(R, alpha));
    }
    return {
      ratioMin: ratioMin, ratioMax: ratioMax, samples: samples, alpha: alpha,
      ratios: ratios, hohmann: hohmann, biParabolic: biParabolic, biElliptic: biElliptic,
      crossover: findCrossoverRatio()
    };
  }

  /* ---------------- Physical transfer analyses ---------------- */

  function hohmannAnalysis(r1, r2, mu) {
    mu = muOf(mu);
    var t = O.hohmannTransfer(r1, r2, mu);
    var v1 = Math.sqrt(mu / r1);
    return {
      kind: 'hohmann', r1: r1, r2: r2, mu: mu,
      dv1: t.dv1, dv2: t.dv2, totalDv: t.totalDv,
      timeOfFlightSec: t.timeOfFlightSec,
      normalizedTotalDv: t.totalDv / v1,
      circularSpeed1: v1, circularSpeed2: t.circularSpeed2,
      transferSemiMajorAxis: t.transferSemiMajorAxis,
      transferEccentricity: t.transferEccentricity,
      burns: [
        { label: 'Burn 1 (r1 injection)', dv: t.dv1, atRadius: r1 },
        { label: 'Burn 2 (r2 circularize)', dv: t.dv2, atRadius: r2 }
      ]
    };
  }

  function biEllipticAnalysis(r1, r2, rb, mu) {
    mu = muOf(mu);
    var t = O.biEllipticTransfer(r1, r2, rb, mu);
    var v1 = Math.sqrt(mu / r1);
    return {
      kind: 'bi-elliptic', r1: r1, r2: r2, rb: rb, mu: mu,
      dv1: t.dv1, dv2: t.dv2, dv3: t.dv3, totalDv: t.totalDv,
      timeOfFlightSec: t.timeOfFlightSec,
      normalizedTotalDv: t.totalDv / v1,
      circularSpeed1: v1, circularSpeed2: Math.sqrt(mu / r2),
      semiMajorAxis1: t.semiMajorAxis1, semiMajorAxis2: t.semiMajorAxis2,
      hohmannTotalDv: t.hohmannTotalDv,
      savingsDv: t.savingsDv, savingsPercent: t.savingsPercent,
      beatsHohmann: t.beatsHohmann,
      criticalRatio: t.criticalRatio, aboveCriticalRatio: t.aboveCriticalRatio,
      burns: [
        { label: 'Burn 1 (r1 raise)', dv: t.dv1, atRadius: r1 },
        { label: 'Burn 2 (rb redirect)', dv: t.dv2, atRadius: rb },
        { label: 'Burn 3 (r2 circularize)', dv: t.dv3, atRadius: r2 }
      ]
    };
  }

  /* Bi-parabolic limit as a numeric analysis object. */
  function biParabolicAnalysis(r1, r2, mu) {
    mu = muOf(mu);
    var v1 = Math.sqrt(mu / r1), v2 = Math.sqrt(mu / r2);
    var dv1 = (SQRT2 - 1) * v1, dv3 = (SQRT2 - 1) * v2;
    var total = dv1 + dv3;
    var h = O.hohmannTransfer(r1, r2, mu);
    return {
      kind: 'bi-parabolic-limit', r1: r1, r2: r2, rb: Infinity, mu: mu,
      dv1: dv1, dv2: 0, dv3: dv3, totalDv: total,
      timeOfFlightSec: Infinity,
      normalizedTotalDv: total / v1,
      circularSpeed1: v1, circularSpeed2: v2,
      hohmannTotalDv: h.totalDv,
      savingsDv: h.totalDv - total,
      savingsPercent: h.totalDv > 0 ? 100 * (h.totalDv - total) / h.totalDv : 0,
      beatsHohmann: total < h.totalDv
    };
  }

  /* Verdict between Hohmann and a finite bi-elliptic at rb. */
  function compareTransfers(r1, r2, rb, mu) {
    mu = muOf(mu);
    var h = hohmannAnalysis(r1, r2, mu);
    var b = biEllipticAnalysis(r1, r2, rb, mu);
    var p = biParabolicAnalysis(r1, r2, mu);
    var winner = b.totalDv < h.totalDv ? 'bi-elliptic' : 'hohmann';
    return {
      r1: r1, r2: r2, rb: rb, mu: mu,
      ratio: r2 / r1, alpha: rb / r2,
      hohmann: h, biElliptic: b, biParabolic: p,
      winner: winner,
      marginDv: Math.abs(h.totalDv - b.totalDv),
      marginPercent: h.totalDv > 0 ? 100 * Math.abs(h.totalDv - b.totalDv) / h.totalDv : 0,
      crossoverRatio: C.CRITICAL_BI_ELLIPTIC_RATIO,
      finiteCrossoverRatio: crossoverForAlpha(rb / r2)
    };
  }

  /* ---------------- Plane change ---------------- */

  /* Single-burn pure plane change: 2 v sin(di/2). */
  function planeChangeDv(v, deltaIRad) {
    v = positive(v, 'Orbit speed');
    var di = finite(deltaIRad, 'Plane change angle');
    var smallestTurn = Math.acos(Math.max(-1, Math.min(1, Math.cos(di))));
    return 2 * v * Math.sin(smallestTurn / 2);
  }

  /* ---------------- Tsiolkovsky rocket equation ---------------- */

  /* Mass ratio m0/mf = exp(dv / (Isp g0)). */
  function tsiolkovskyMassRatio(dv, ispSec, g0) {
    dv = finite(dv, 'Delta-v');
    if (dv < 0) throw new RangeError('Delta-v must be non negative.');
    var ve = positive(ispSec, 'Specific impulse') * (g0 === undefined ? C.G0 : positive(g0, 'Standard gravity'));
    return Math.exp(dv / ve);
  }

  /* Propellant mass fraction 1 - mf/m0 = 1 - exp(-dv/(Isp g0)). */
  function propellantFraction(dv, ispSec, g0) {
    return 1 - 1 / tsiolkovskyMassRatio(dv, ispSec, g0);
  }

  /* Propellant kg needed to push payloadKg through dv at ispSec (single stage). */
  function propellantMassKg(dv, ispSec, payloadKg, g0) {
    payloadKg = positive(payloadKg, 'Payload mass');
    return payloadKg * (tsiolkovskyMassRatio(dv, ispSec, g0) - 1);
  }

  /* Achievable dv for a given mass ratio and Isp. */
  function achievableDv(ispSec, massRatio, g0) {
    var ve = positive(ispSec, 'Specific impulse') * (g0 === undefined ? C.G0 : positive(g0, 'Standard gravity'));
    return ve * Math.log(positive(massRatio, 'Mass ratio'));
  }

  /* ---------------- Transfer ellipse geometry ---------------- */

  function ellipseSpec(rp, ra) {
    positive(rp, 'Periapsis radius');
    positive(ra, 'Apoapsis radius');
    var a = (rp + ra) / 2;
    return {
      semiMajorAxis: a,
      eccentricity: (ra - rp) / (ra + rp),
      periapsis: rp, apoapsis: ra,
      semiMinorAxis: Math.sqrt(rp * ra),
      centerOffset: a - rp
    };
  }

  /* Ellipse parameters for drawing the transfer arcs (perifocal frame,
   * origin at the primary focus, departure at nu = 0). */
  function transferGeometry(r1, r2, rb) {
    positive(r1, 'Initial radius');
    positive(r2, 'Target radius');
    var g = {
      r1: r1, r2: r2,
      hohmann: ellipseSpec(Math.min(r1, r2), Math.max(r1, r2))
    };
    if (rb !== undefined && rb !== null) {
      positive(rb, 'Intermediate apsis');
      if (rb >= Math.max(r1, r2)) {
        g.biEllipticLeg1 = ellipseSpec(r1, rb);
        g.biEllipticLeg2 = ellipseSpec(Math.min(r2, rb), Math.max(r2, rb));
      }
    }
    return g;
  }

  /* ---------------- Mission profiles ---------------- */

  var MISSION_PROFILES = Object.freeze([
    {
      id: 'leo-geo', name: 'LEO to GEO',
      mu: C.MU_EARTH, r1: C.LEO_RADIUS, r2: C.GEO_RADIUS, rb: 2 * C.GEO_RADIUS,
      deltaIDeg: 0, ispSec: 322,
      note: 'Geostationary raise from a 400 km parking orbit; ratio 6.22 sits below the crossover.'
    },
    {
      id: 'leo-iss', name: 'LEO to ISS Rendezvous',
      mu: C.MU_EARTH, r1: C.LEO_RADIUS, r2: C.R_EARTH + 420000, rb: 2 * (C.R_EARTH + 420000),
      deltaIDeg: 0, ispSec: 322,
      note: 'Small 20 km raise to a station orbit; Hohmann is nearly optimal by inspection.'
    },
    {
      id: 'leo-lunar', name: 'LEO to Lunar Transfer',
      mu: C.MU_EARTH, r1: C.LEO_RADIUS, r2: C.MOON_ORBIT_RADIUS, rb: 2 * C.MOON_ORBIT_RADIUS,
      deltaIDeg: 5.145, ispSec: 322,
      note: 'Translunar raise at ratio 56.7, deep above the crossover; lunar plane change shown separately.'
    },
    {
      id: 'earth-mars', name: 'Earth to Mars Hohmann',
      mu: C.MU_SUN, r1: 1.0 * C.AU, r2: 1.524 * C.AU, rb: 2 * 1.524 * C.AU,
      deltaIDeg: 1.85, ispSec: 322,
      note: 'Heliocentric minimum energy transfer; ratio 1.524 keeps Hohmann optimal.'
    },
    {
      id: 'ratio-15', name: 'High-Ratio r2/r1 = 15',
      mu: C.MU_EARTH, r1: C.LEO_RADIUS, r2: 15 * C.LEO_RADIUS, rb: 50 * C.LEO_RADIUS,
      deltaIDeg: 0, ispSec: 322,
      note: 'Ratio 15 exceeds the 11.94 crossover, so the three burn bi-elliptic wins on propellant.'
    }
  ]);

  function profileById(id) {
    for (var i = 0; i < MISSION_PROFILES.length; i++) {
      if (MISSION_PROFILES[i].id === id) return MISSION_PROFILES[i];
    }
    return null;
  }

  /* Full comparator output for one mission profile or custom spec. */
  function analyzeMission(spec) {
    var r1 = positive(spec.r1, 'Initial radius');
    var r2 = positive(spec.r2, 'Target radius');
    var mu = muOf(spec.mu);
    if (r2 < r1) throw new RangeError('Comparator covers outward transfers (r2 >= r1).');
    var rb = spec.rb === undefined ? 2 * r2 : positive(spec.rb, 'Intermediate apsis');
    if (rb < r2) throw new RangeError('Intermediate apsis must sit at or beyond r2.');
    var diRad = spec.deltaIRad !== undefined ? finite(spec.deltaIRad, 'Plane change') :
      (spec.deltaIDeg !== undefined ? finite(spec.deltaIDeg, 'Plane change') * RAD : 0);
    var ispSec = spec.ispSec === undefined ? 322 : positive(spec.ispSec, 'Specific impulse');
    var payloadKg = spec.payloadKg === undefined ? 4200 : positive(spec.payloadKg, 'Payload mass');

    var cmp = compareTransfers(r1, r2, rb, mu);
    var bestDv = Math.min(cmp.hohmann.totalDv, cmp.biElliptic.totalDv);
    var v1 = Math.sqrt(mu / r1);
    var planeDv = planeChangeDv(v1, diRad);
    var combined = null;
    if (diRad > 0) {
      var h = cmp.hohmann;
      combined = O.combinedPlaneChange(v1, h.dv1 + v1, diRad);
    }
    return {
      id: spec.id || 'custom', name: spec.name || 'Custom transfer',
      mu: mu, r1: r1, r2: r2, rb: rb,
      ratio: r2 / r1, alpha: rb / r2,
      deltaIRad: diRad, ispSec: ispSec, payloadKg: payloadKg,
      note: spec.note || '',
      comparison: cmp,
      winner: cmp.winner,
      bestTotalDv: bestDv,
      planeChangeDv: planeDv,
      combinedDepartureBurnDv: combined ? combined.dv : null,
      planeChangeSplitDv: combined ? combined.twoBurnSplitCost : null,
      propellant: {
        ispSec: ispSec, payloadKg: payloadKg, g0: C.G0,
        massRatio: tsiolkovskyMassRatio(bestDv, ispSec),
        propellantFraction: propellantFraction(bestDv, ispSec),
        propellantMassKg: propellantMassKg(bestDv, ispSec, payloadKg)
      },
      crossoverRatio: C.CRITICAL_BI_ELLIPTIC_RATIO
    };
  }

  /* All five reference mission analyses. */
  function compareMissions() {
    return MISSION_PROFILES.map(function (p) { return analyzeMission(p); });
  }

  /* ---------------- CSV (formula injection safe) ---------------- */

  function csvCell(value) {
    var s = value === null || value === undefined ? '' : String(value);
    var formula = /^[\t\r\n]/.test(s) || /^[\p{White_Space}\p{Cc}\p{Cf}\p{M}]*[=+\-@]/u.test(s);
    if (typeof value !== 'number' && formula) s = "'" + s;
    if (/[",\n\r]/.test(s) || (typeof value !== 'number' && formula)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function csvRow(values) { return values.map(csvCell).join(','); }
  function csvTable(header, rows) {
    return [csvRow(header)].concat(rows.map(csvRow)).join('\r\n') + '\r\n';
  }

  /* ---------------- Audit exports (SHA-256 checksummed) ---------------- */

  /* Deterministic audit payload for one analyzed mission. */
  function auditPayload(analysis, options) {
    options = options || {};
    var cmp = analysis.comparison;
    var payload = {
      schema: 'orbitlab-transfer-audit/v1',
      tool: 'OrbitLab Transfer & Propulsion Comparator',
      mission: {
        id: analysis.id, name: analysis.name,
        gravitationalParameterM3S2: analysis.mu,
        initialRadiusM: analysis.r1, targetRadiusM: analysis.r2,
        intermediateApsisM: analysis.rb, radiusRatio: analysis.ratio,
        planeChangeRad: analysis.deltaIRad, specificImpulseSec: analysis.ispSec,
        payloadMassKg: analysis.payloadKg
      },
      hohmann: {
        burn1DvMps: cmp.hohmann.dv1, burn2DvMps: cmp.hohmann.dv2,
        totalDvMps: cmp.hohmann.totalDv, timeOfFlightSec: cmp.hohmann.timeOfFlightSec,
        normalizedDvOverV1: cmp.hohmann.normalizedTotalDv
      },
      biElliptic: {
        burn1DvMps: cmp.biElliptic.dv1, burn2DvMps: cmp.biElliptic.dv2,
        burn3DvMps: cmp.biElliptic.dv3, totalDvMps: cmp.biElliptic.totalDv,
        timeOfFlightSec: cmp.biElliptic.timeOfFlightSec,
        normalizedDvOverV1: cmp.biElliptic.normalizedTotalDv,
        beatsHohmann: cmp.biElliptic.beatsHohmann
      },
      biParabolicLimit: {
        totalDvMps: cmp.biParabolic.totalDv, beatsHohmann: cmp.biParabolic.beatsHohmann
      },
      crossover: {
        biparabolicCrossoverRatio: cmp.crossoverRatio,
        finiteApsisCrossoverRatio: cmp.finiteCrossoverRatio,
        aboveBiparabolicCrossover: analysis.ratio > cmp.crossoverRatio
      },
      planeChange: {
        deltaIRad: analysis.deltaIRad,
        purePlaneChangeDvMps: analysis.planeChangeDv,
        combinedDepartureBurnDvMps: analysis.combinedDepartureBurnDv,
        splitBurnDvMps: analysis.planeChangeSplitDv
      },
      propulsion: {
        winner: analysis.winner,
        missionDvMps: analysis.bestTotalDv,
        massRatio: analysis.propellant.massRatio,
        propellantFraction: analysis.propellant.propellantFraction,
        propellantMassKg: analysis.propellant.propellantMassKg,
        g0Mps2: C.G0
      },
      model: {
        idealization: 'Coplanar circular two-body Keplerian orbits, impulsive burns (patched-conic).',
        excluded: 'No J2 oblateness, atmospheric drag, third-body perturbations, or finite thrust.',
        crossoverNote: '11.94 is the rb->infinity asymptote; a finite remote apsis raises the true crossover.',
        digestNote: 'SHA-256 is an unkeyed tamper-detection digest, not a signature or proof of origin.'
      }
    };
    if (options.epochUtc) payload.epochUtc = String(options.epochUtc);
    return payload;
  }

  function digestPayload(payload) {
    return O.sha256Hex(O.canonicalJson(payload));
  }

  /* JSON export: hashed payload + integrity block (same shape as the mission manifest). */
  function exportAuditJson(analysis, options) {
    var payload = auditPayload(analysis, options);
    var integrity = {
      algorithm: 'SHA-256',
      kind: 'unkeyed tamper-detection digest',
      payloadSha256: digestPayload(payload)
    };
    return O.canonicalJson({ audit: payload, integrity: integrity });
  }

  /* Recompute an export's digest. Tolerates the stored key order. */
  function verifyAuditJson(text) {
    if (typeof text !== 'string') throw new TypeError('Audit text must be a string.');
    var doc;
    try { doc = JSON.parse(text); } catch (e) { return { ok: false, error: 'invalid JSON: ' + e.message }; }
    if (!doc || typeof doc !== 'object' || !doc.audit || typeof doc.audit !== 'object' ||
        !doc.integrity || typeof doc.integrity !== 'object' ||
        typeof doc.integrity.payloadSha256 !== 'string') {
      return { ok: false, error: 'missing audit or integrity block' };
    }
    if (doc.audit.schema !== 'orbitlab-transfer-audit/v1' ||
        doc.integrity.algorithm !== 'SHA-256' ||
        !/^[0-9a-f]{64}$/.test(doc.integrity.payloadSha256)) {
      return { ok: false, error: 'malformed audit schema, algorithm or digest' };
    }
    var expected;
    try { expected = digestPayload(doc.audit); } catch (e2) { return { ok: false, error: e2.message }; }
    return {
      ok: expected === doc.integrity.payloadSha256,
      expected: expected, found: doc.integrity.payloadSha256,
      algorithm: doc.integrity.algorithm || 'SHA-256'
    };
  }

  function auditRows(analysis) {
    var cmp = analysis.comparison;
    return [
      ['mission', analysis.name, ''],
      ['mu_m3_s2', analysis.mu, 'm3/s2'],
      ['r1_m', analysis.r1, 'm'],
      ['r2_m', analysis.r2, 'm'],
      ['radius_ratio', analysis.ratio, 'r2/r1'],
      ['rb_m', analysis.rb, 'm'],
      ['hohmann_dv1_mps', cmp.hohmann.dv1, 'm/s'],
      ['hohmann_dv2_mps', cmp.hohmann.dv2, 'm/s'],
      ['hohmann_total_dv_mps', cmp.hohmann.totalDv, 'm/s'],
      ['hohmann_tof_sec', cmp.hohmann.timeOfFlightSec, 's'],
      ['bielliptic_dv1_mps', cmp.biElliptic.dv1, 'm/s'],
      ['bielliptic_dv2_mps', cmp.biElliptic.dv2, 'm/s'],
      ['bielliptic_dv3_mps', cmp.biElliptic.dv3, 'm/s'],
      ['bielliptic_total_dv_mps', cmp.biElliptic.totalDv, 'm/s'],
      ['bielliptic_tof_sec', cmp.biElliptic.timeOfFlightSec, 's'],
      ['biparabolic_total_dv_mps', cmp.biParabolic.totalDv, 'm/s'],
      ['crossover_ratio_biparabolic', cmp.crossoverRatio, 'r2/r1'],
      ['winner', analysis.winner, ''],
      ['plane_change_dv_mps', analysis.planeChangeDv, 'm/s'],
      ['plane_change_rad', analysis.deltaIRad, 'rad'],
      ['isp_sec', analysis.ispSec, 's'],
      ['mass_ratio', analysis.propellant.massRatio, 'm0/mf'],
      ['propellant_fraction', analysis.propellant.propellantFraction, 'kg/kg'],
      ['propellant_mass_kg', analysis.propellant.propellantMassKg, 'kg']
    ];
  }

  /* CSV export with formula-injection-safe cells and an embedded digest row. */
  function exportAuditCsv(analysis, options) {
    var payload = auditPayload(analysis, options);
    var rows = auditRows(analysis);
    rows.push(['sha256_payload', digestPayload(payload), 'unkeyed digest']);
    return csvTable(['metric', 'value', 'unit'], rows);
  }

  /* Markdown report with the same checksummed payload digest. */
  function exportAuditMarkdown(analysis, options) {
    var payload = auditPayload(analysis, options);
    var cmp = analysis.comparison;
    var f = function (v, d) { return isFinite(v) ? Number(v).toFixed(d === undefined ? 3 : d) : 'n/a'; };
    var lines = [
      '# OrbitLab Transfer Audit: ' + analysis.name,
      '',
      'Mission: r1 ' + f(analysis.r1 / 1000, 1) + ' km -> r2 ' + f(analysis.r2 / 1000, 1) +
        ' km (ratio ' + f(analysis.ratio, 4) + '), rb ' + f(analysis.rb / 1000, 1) + ' km.',
      '',
      '| Quantity | Hohmann | Bi-Elliptic |',
      '| --- | --- | --- |',
      '| Burn 1 dv (m/s) | ' + f(cmp.hohmann.dv1) + ' | ' + f(cmp.biElliptic.dv1) + ' |',
      '| Burn 2 dv (m/s) | ' + f(cmp.hohmann.dv2) + ' | ' + f(cmp.biElliptic.dv2) + ' |',
      '| Burn 3 dv (m/s) | - | ' + f(cmp.biElliptic.dv3) + ' |',
      '| Total dv (m/s) | ' + f(cmp.hohmann.totalDv) + ' | ' + f(cmp.biElliptic.totalDv) + ' |',
      '| Flight time (s) | ' + f(cmp.hohmann.timeOfFlightSec, 0) + ' | ' + f(cmp.biElliptic.timeOfFlightSec, 0) + ' |',
      '',
      'Winner: ' + analysis.winner + ' at ' + f(analysis.bestTotalDv) + ' m/s. ' +
        'Bi-parabolic limit ' + f(cmp.biParabolic.totalDv) + ' m/s; crossover r2/r1 = ' +
        f(cmp.crossoverRatio, 6) + '.',
      '',
      'Plane change ' + f(analysis.deltaIRad / RAD, 2) + ' deg at r1: ' + f(analysis.planeChangeDv) +
        ' m/s pure turn. Isp ' + f(analysis.ispSec, 0) + ' s gives mass ratio ' +
        f(analysis.propellant.massRatio, 4) + ' and propellant fraction ' +
        f(analysis.propellant.propellantFraction, 4) + '.',
      '',
      'Model: coplanar circular two-body orbits with impulsive burns (patched-conic idealization); ' +
        'no J2 oblateness, atmospheric drag, third-body perturbations or finite thrust. ' +
        'The 11.94 crossover is the rb -> infinity asymptote; a finite remote apsis raises the true crossover.',
      '',
      'Integrity (unkeyed SHA-256 tamper-detection digest, not a signature):',
      '',
      '    payload: ' + digestPayload(payload)
    ];
    return lines.join('\n') + '\n';
  }

  /* ---------------- #orb= bookmark codec ---------------- */
  /* Format: v1|m:<id>|r:<ratio>|b:<alpha>|i:<deg>|s:<ispSec> in canonical order. */

  var BOOKMARK_KEYS = ['m', 'r', 'b', 'i', 's'];
  var BOOKMARK_LIMITS = { r: [1, 100], b: [1, 1000], i: [0, 180], s: [50, 10000] };

  function encodeBookmark(state) {
    if (!state || typeof state !== 'object') throw new TypeError('Bookmark state must be an object.');
    var parts = ['v1'];
    var m = state.m === undefined ? 'leo-geo' : String(state.m);
    if (!/^[a-z0-9-]{1,32}$/.test(m)) throw new RangeError('Mission key is malformed.');
    parts.push('m:' + m);
    var nums = { r: state.r, b: state.b, i: state.i, s: state.s };
    ['r', 'b', 'i', 's'].forEach(function (k) {
      var v = nums[k];
      if (v === undefined || v === null) return;
      v = Number(v);
      if (!isFinite(v)) throw new RangeError('Bookmark value ' + k + ' must be finite.');
      var lim = BOOKMARK_LIMITS[k];
      if (v < lim[0] || v > lim[1]) throw new RangeError('Bookmark value ' + k + ' out of range.');
      parts.push(k + ':' + String(Math.round(v * 1e6) / 1e6));
    });
    return '#orb=' + parts.join('|');
  }

  function decodeBookmark(hash) {
    if (typeof hash !== 'string' || hash.indexOf('#orb=') !== 0) return null;
    var body = hash.slice(5);
    if (!body || body.length > 200) return null;
    var parts = body.split('|');
    if (parts[0] !== 'v1' || parts.length < 2) return null;
    var seen = {}, out = {};
    for (var i = 1; i < parts.length; i++) {
      var p = parts[i];
      if (!/^[a-z]:[A-Za-z0-9.+-]{1,32}$/.test(p)) return null;
      var tag = p[0], val = p.slice(2);
      if (BOOKMARK_KEYS.indexOf(tag) < 0 || seen[tag]) return null;
      seen[tag] = true;
      if (tag === 'm') {
        if (!/^[a-z0-9-]{1,32}$/.test(val)) return null;
        out.m = val;
      } else {
        var num = Number(val);
        if (!isFinite(num)) return null;
        var lim = BOOKMARK_LIMITS[tag];
        if (num < lim[0] || num > lim[1]) return null;
        out[tag] = num;
      }
    }
    return out;
  }

  /* ---------------- In-page self tests ---------------- */

  var SHA256_KATS = [
    { msg: '', hex: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
    { msg: 'abc', hex: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' },
    {
      msg: 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      hex: '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
    },
    { msg: 'OrbitLab', hex: '1f9d1acbe74177623adbbec87266b62deee55298e984766016852a855baf920d' }
  ];

  /* Battery executed in the page and mirrored by the Node suite. */
  function selfTests() {
    var results = [];
    function record(id, name, fn) {
      try {
        var detail = fn();
        results.push({ id: id, name: name, passed: true, detail: detail || 'ok' });
      } catch (e) {
        results.push({ id: id, name: name, passed: false, detail: e.message });
      }
    }
    function claim(cond, msg) { if (!cond) throw new Error(msg); }

    record('vis-viva', 'Vis-viva specific energy conservation', function () {
      var mu = C.MU_EARTH, a = C.LEO_RADIUS * 3, e = 0.4, worst = 0;
      var rp = a * (1 - e), ra = a * (1 + e), expected = energyForSemiMajorAxis(a, mu);
      for (var i = 0; i <= 16; i++) {
        var nu = Math.PI * i / 16;
        var r = a * (1 - e * e) / (1 + e * Math.cos(nu));
        var v = visVivaSpeed(r, a, mu);
        var err = Math.abs((specificEnergy(r, v, mu) - expected) / expected);
        if (err > worst) worst = err;
      }
      claim(worst < 1e-12, 'energy mismatch ' + worst);
      claim(visVivaSpeed(rp, a, mu) > visVivaSpeed(ra, a, mu), 'periapsis should be faster');
      return 'max relative energy error ' + worst.toExponential(2);
    });

    record('kepler-third', 'Kepler third law T^2 / a^3 constant', function () {
      var mu = C.MU_EARTH, ref = 4 * Math.PI * Math.PI / mu, worst = 0;
      [C.LEO_RADIUS, 2e7, C.GEO_RADIUS].forEach(function (a) {
        var T = orbitalPeriodSec(a, mu);
        var rel = Math.abs(T * T / (a * a * a) - ref) / ref;
        if (rel > worst) worst = rel;
      });
      claim(worst < 1e-12, 'period scaling mismatch ' + worst);
      return 'T^2/a^3 = 4pi^2/mu within ' + worst.toExponential(2);
    });

    record('crossover', 'Bi-elliptic crossover at 11.94', function () {
      var root = findCrossoverRatio();
      claim(Math.abs(root - C.CRITICAL_BI_ELLIPTIC_RATIO) < 1e-4, 'root ' + root);
      claim(Math.abs(normalizedMargin(root)) < 1e-9, 'residual at root');
      claim(normalizedMargin(6) > 0, 'Hohmann should win below crossover');
      claim(normalizedMargin(20) < 0, 'bi-parabolic should win above crossover');
      var finite = crossoverForAlpha(3);
      claim(finite === null || finite > root, 'finite apsis crossover must exceed the asymptote');
      return 'root ' + root.toFixed(6) + ' vs constant ' + C.CRITICAL_BI_ELLIPTIC_RATIO;
    });

    record('tsiolkovsky', 'Rocket equation monotonicity and identity', function () {
      var isp = 320, dv = 3000;
      var mr = tsiolkovskyMassRatio(dv, isp);
      claim(Math.abs(Math.log(mr) - dv / (isp * C.G0)) < 1e-12, 'mass ratio identity');
      claim(Math.abs(propellantFraction(dv, isp) - (1 - 1 / mr)) < 1e-15, 'fraction identity');
      claim(propellantFraction(dv + 500, isp) > propellantFraction(dv, isp), 'dv monotonicity');
      claim(propellantFraction(dv, isp + 50) < propellantFraction(dv, isp), 'Isp monotonicity');
      claim(Math.abs(tsiolkovskyMassRatio(isp * C.G0 * Math.LN2, isp) - 2) < 1e-12, 'ln2 check');
      return 'MR ' + mr.toFixed(4) + ', fraction ' + propellantFraction(dv, isp).toFixed(4);
    });

    record('alpha-identity', 'Bi-elliptic alpha = 1 degenerates to Hohmann', function () {
      var worst = 0;
      [1.5, 6.22, 15, 25].forEach(function (R) {
        var d = Math.abs(biEllipticNormalized(R, 1) - hohmannNormalized(R));
        if (d > worst) worst = d;
      });
      claim(worst < 1e-12, 'alpha=1 mismatch ' + worst);
      return 'max |bi-elliptic - Hohmann| ' + worst.toExponential(2);
    });

    record('plane-change', 'Plane change 2v sin(di/2)', function () {
      var v = 7700;
      claim(Math.abs(planeChangeDv(v, 0)) < 1e-12, 'zero angle');
      claim(Math.abs(planeChangeDv(v, 60 * RAD) - v) < 1e-9, '60 deg should cost exactly v');
      claim(Math.abs(planeChangeDv(v, Math.PI) - 2 * v) < 1e-9, '180 deg should cost 2v');
      claim(planeChangeDv(v, 30 * RAD) < planeChangeDv(v, 60 * RAD), 'monotonic');
      return '60 deg costs ' + planeChangeDv(v, 60 * RAD).toFixed(1) + ' m/s';
    });

    record('csv-escape', 'CSV formula-injection escaping', function () {
      var bad = csvCell('=1+1');
      claim(bad === '"\'=1+1"', 'formula cell: ' + bad);
      var quoted = csvCell('say "hi"');
      claim(quoted === '"say ""hi"""', 'quote doubling: ' + quoted);
      claim(csvCell('a,b') === '"a,b"', 'comma quoting');
      claim(csvCell('x\ny') === '"x\ny"', 'newline quoting');
      claim(csvCell('plain') === 'plain', 'plain cell untouched');
      return 'formula, quote, comma and newline cells escaped';
    });

    record('tamper', 'Checksum tamper detection', function () {
      var a = analyzeMission(profileById('leo-geo'));
      var text = exportAuditJson(a);
      claim(verifyAuditJson(text).ok === true, 'clean export must verify');
      var i = text.indexOf('"totalDvMps":');
      claim(i > 0, 'anchor missing');
      var tampered = text.slice(0, i + 15) + (text[i + 15] === '9' ? '8' : '9') + text.slice(i + 16);
      claim(verifyAuditJson(tampered).ok === false, 'tampered export must fail');
      return 'clean verifies, single-digit edit detected';
    });

    record('sha256', 'FIPS 180-4 SHA-256 known answers', function () {
      var long = new Array(1000001).join('a');
      var kats = SHA256_KATS.concat([
        { msg: long, hex: 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0' }
      ]);
      kats.forEach(function (k) {
        var got = O.sha256Hex(k.msg);
        claim(got === k.hex, 'digest mismatch for len ' + k.msg.length);
      });
      return kats.length + ' known-answer vectors pass';
    });

    record('bookmark', 'URL bookmark codec round trip and rejection', function () {
      var state = { m: 'leo-geo', r: 6.22, b: 2, i: 28.5, s: 322 };
      var encoded = encodeBookmark(state);
      claim(encoded === '#orb=v1|m:leo-geo|r:6.22|b:2|i:28.5|s:322', 'encoding: ' + encoded);
      var back = decodeBookmark(encoded);
      claim(back && back.m === 'leo-geo' && Math.abs(back.r - 6.22) < 1e-9 && Math.abs(back.i - 28.5) < 1e-9,
        'round trip mismatch');
      ['#orb=v1|x:1', '#orb=v2|m:leo-geo', '#orb=v1|m:bad id', '#orb=v1|r:abc',
       '#orb=v1|r:500', '#orb=', '#other=v1|m:leo-geo', '#orb=v1|m:leo-geo|m:leo-iss'].forEach(function (bad) {
        claim(decodeBookmark(bad) === null, 'accepted ' + bad);
      });
      return 'round trips, 7 malformed hashes rejected';
    });

    record('audit-determinism', 'Audit export is deterministic', function () {
      var a = analyzeMission(profileById('earth-mars'));
      var first = exportAuditJson(a), second = exportAuditJson(a);
      claim(first === second, 'exports differ');
      var csv = exportAuditCsv(a);
      claim(csv.indexOf('sha256_payload') > 0, 'csv digest row missing');
      claim(exportAuditMarkdown(a).indexOf('tamper-detection') > 0, 'md digest label missing');
      return 'JSON export byte identical across runs';
    });

    record('scale-free', 'Normalized curves are scale free', function () {
      var a = analyzeMission(profileById('leo-geo'));
      var b = analyzeMission({ r1: 2 * C.LEO_RADIUS, r2: 2 * C.GEO_RADIUS, rb: 4 * C.GEO_RADIUS, mu: C.MU_EARTH });
      claim(Math.abs(a.comparison.hohmann.normalizedTotalDv - b.comparison.hohmann.normalizedTotalDv) < 1e-12,
        'normalized dv should be scale invariant');
      return 'doubling all radii keeps dv/v1 identical';
    });

    return results;
  }

  return {
    version: '1.0.0',
    MISSION_PROFILES: MISSION_PROFILES,
    profileById: profileById,
    visVivaSpeed: visVivaSpeed,
    circularSpeed: circularSpeed,
    specificEnergy: specificEnergy,
    energyForSemiMajorAxis: energyForSemiMajorAxis,
    orbitalPeriodSec: orbitalPeriodSec,
    hohmannNormalized: hohmannNormalized,
    biParabolicNormalized: biParabolicNormalized,
    biEllipticNormalized: biEllipticNormalized,
    normalizedMargin: normalizedMargin,
    findCrossoverRatio: findCrossoverRatio,
    crossoverForAlpha: crossoverForAlpha,
    transferCurve: transferCurve,
    hohmannAnalysis: hohmannAnalysis,
    biEllipticAnalysis: biEllipticAnalysis,
    biParabolicAnalysis: biParabolicAnalysis,
    compareTransfers: compareTransfers,
    planeChangeDv: planeChangeDv,
    tsiolkovskyMassRatio: tsiolkovskyMassRatio,
    propellantFraction: propellantFraction,
    propellantMassKg: propellantMassKg,
    achievableDv: achievableDv,
    ellipseSpec: ellipseSpec,
    transferGeometry: transferGeometry,
    analyzeMission: analyzeMission,
    compareMissions: compareMissions,
    auditPayload: auditPayload,
    digestPayload: digestPayload,
    exportAuditJson: exportAuditJson,
    verifyAuditJson: verifyAuditJson,
    exportAuditCsv: exportAuditCsv,
    exportAuditMarkdown: exportAuditMarkdown,
    auditRows: auditRows,
    csvCell: csvCell,
    csvRow: csvRow,
    csvTable: csvTable,
    encodeBookmark: encodeBookmark,
    decodeBookmark: decodeBookmark,
    selfTests: selfTests,
    SHA256_KATS: SHA256_KATS
  };
});
