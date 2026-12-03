/* OrbitLab transfer and propulsion laboratory UI. Depends on orbit.js exposing
 * window.OrbitLab and transferlab.js exposing window.OrbitLabTransferLab. */
(function () {
  'use strict';
  var O = window.OrbitLab, TL = window.OrbitLabTransferLab;
  if (!O || !TL) { console.error('OrbitLab transfer laboratory engine did not load.'); return; }
  var C = O.CONSTANTS, NS = 'http://www.w3.org/2000/svg';
  var doc = window.document;
  var RATIO_MIN = 1.5, RATIO_MAX = 25;

  var lab = {
    missionId: 'leo-geo',
    r1: C.LEO_RADIUS,
    mu: C.MU_EARTH,
    ratio: C.GEO_RADIUS / C.LEO_RADIUS,
    alpha: 2,
    inclDeg: 0,
    ispSec: 322,
    cursorRatio: C.GEO_RADIUS / C.LEO_RADIUS,
    lastExport: null,
    lastExportName: null
  };

  function $(id) { return doc.getElementById(id); }
  function el(tag, attrs, text) {
    var node = doc.createElementNS(NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.setAttribute('class', attrs[k]);
      else node.setAttribute(k, String(attrs[k]));
    });
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function html(tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }
  function num(v, digits) {
    if (!isFinite(v)) return 'n/a';
    var d = digits === undefined ? 2 : digits;
    return Number(v).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
  }
  function sci(v, digits) {
    if (!isFinite(v)) return 'n/a';
    return Number(v).toExponential(digits === undefined ? 2 : digits);
  }
  function compact(v, digits) {
    var d = digits === undefined ? 2 : digits;
    if (!isFinite(v)) return 'n/a';
    if (Math.abs(v) >= 1e9) return num(v / 1e9, d) + ' Gm';
    if (Math.abs(v) >= 1e6) return num(v / 1e6, d) + ' Mm';
    if (Math.abs(v) >= 1e3) return num(v / 1e3, d) + ' km';
    return num(v, d);
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  var SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];

  function chartPoint(svg, event, width, height) {
    var rect = svg.getBoundingClientRect(), scale = Math.min(rect.width / width, rect.height / height);
    if (!(scale > 0)) return [0, 0];
    var offsetX = (rect.width - width * scale) / 2, offsetY = (rect.height - height * scale) / 2;
    return [(event.clientX - rect.left - offsetX) / scale, (event.clientY - rect.top - offsetY) / scale];
  }

  function showTooltip(id, x, y, title, rows) {
    var tip = $(id);
    if (!tip) return;
    clear(tip);
    tip.appendChild(html('div', 'tip-title', title));
    rows.forEach(function (row) {
      var line = html('div', 'tip-row');
      var label = html('span', 'tip-label');
      if (row.color) {
        var key = html('i', 'tip-key');
        key.style.background = row.color;
        label.appendChild(key);
      }
      label.appendChild(doc.createTextNode(row.label));
      var value = html('strong', 'tip-value', row.value);
      line.appendChild(label); line.appendChild(value);
      tip.appendChild(line);
    });
    tip.hidden = false;
    var frame = tip.parentNode.getBoundingClientRect();
    var width = 200, height = 24 + rows.length * 19;
    tip.style.left = clamp(x + 14, 4, Math.max(4, frame.width - width)) + 'px';
    tip.style.top = clamp(y - height - 8, 4, Math.max(4, frame.height - height)) + 'px';
  }
  function hideTooltip(id) { var tip = $(id); if (tip) tip.hidden = true; }

  function renderLegend(id, items) {
    var box = $(id);
    if (!box) return;
    clear(box);
    items.forEach(function (item) {
      var row = html('span', 'legend-item');
      var swatch = html('i', 'legend-swatch' + (item.dashed ? ' dashed' : '') + (item.rect ? ' rect' : ''));
      swatch.style.background = item.color;
      row.appendChild(swatch);
      row.appendChild(doc.createTextNode(item.label));
      box.appendChild(row);
    });
  }

  function renderTable(tableId, headers, rows) {
    var table = $(tableId);
    if (!table) return;
    Array.prototype.slice.call(table.childNodes).forEach(function (n) {
      if (n.tagName !== 'CAPTION') table.removeChild(n);
    });
    var thead = html('thead'), hrow = html('tr');
    headers.forEach(function (h) { hrow.appendChild(html('th', null, h)); });
    thead.appendChild(hrow); table.appendChild(thead);
    var tbody = html('tbody');
    rows.forEach(function (row) {
      var tr = html('tr');
      row.forEach(function (cell) { tr.appendChild(html('td', null, cell)); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
  }

  function downloadFile(filename, content, mime) {
    var blob = new Blob([content], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url; a.download = filename;
    doc.body.appendChild(a);
    a.click();
    doc.body.removeChild(a);
    if (URL.revokeObjectURL) setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    var status = $('download-status');
    if (status) status.textContent = 'Downloaded ' + filename;
    return { name: filename, content: content };
  }

  /* ---------------- State ---------------- */

  function profile(id) { return TL.profileById(id); }

  function applyProfile(id) {
    var p = profile(id);
    if (!p) return;
    lab.missionId = id;
    lab.r1 = p.r1; lab.mu = p.mu;
    lab.ratio = p.r2 / p.r1;
    lab.alpha = p.rb / p.r2;
    lab.inclDeg = p.deltaIDeg;
    lab.ispSec = p.ispSec;
    lab.cursorRatio = lab.ratio;
  }

  function currentSpec() {
    var p = profile(lab.missionId);
    var r2 = lab.r1 * lab.ratio;
    return {
      id: p ? p.id : 'custom',
      name: p ? p.name : 'Custom transfer',
      mu: lab.mu, r1: lab.r1, r2: r2, rb: r2 * lab.alpha,
      deltaIDeg: lab.inclDeg, ispSec: lab.ispSec, payloadKg: 4200,
      note: p ? p.note : ''
    };
  }

  function analysis() { return TL.analyzeMission(currentSpec()); }

  /* ---------------- Comparator panel ---------------- */

  function fmtDur(sec) {
    if (!isFinite(sec)) return 'unbounded';
    if (sec >= 86400 * 30) return num(sec / 86400 / 30.44, 1) + ' months';
    if (sec >= 86400) return num(sec / 86400, 2) + ' days';
    return num(sec / 3600, 2) + ' h';
  }

  function renderComparator(a) {
    var cmp = a.comparison;
    var winner = cmp.biElliptic.totalDv < cmp.hohmann.totalDv ? 'Bi-elliptic' : 'Hohmann';
    var margin = Math.abs(cmp.hohmann.totalDv - cmp.biElliptic.totalDv);
    var verdict = $('lab-verdict');
    clear(verdict);
    verdict.appendChild(html('strong', 'verdict-winner',
      winner + ' wins by ' + num(margin, 1) + ' m/s (' + num(cmp.marginPercent, 2) + '%)'));
    var detail = 'Ratio ' + num(a.ratio, 3) + ' at rb = ' + num(a.alpha, 2) + ' x r2. ';
    if (cmp.finiteCrossoverRatio) {
      detail += 'Finite-apsis crossover for this rb sits at r2/r1 = ' + num(cmp.finiteCrossoverRatio, 3) + '.';
    } else {
      detail += 'This remote apsis never beats Hohmann inside r2/r1 <= 1e6.';
    }
    detail += ' The 11.94 figure is the rb to infinity asymptote.';
    verdict.appendChild(html('span', 'verdict-detail', detail));

    var metrics = [
      ['Hohmann total dv', num(cmp.hohmann.totalDv, 1) + ' m/s'],
      ['Bi-elliptic total dv', num(cmp.biElliptic.totalDv, 1) + ' m/s'],
      ['Bi-parabolic limit', num(cmp.biParabolic.totalDv, 1) + ' m/s'],
      ['Hohmann flight time', fmtDur(cmp.hohmann.timeOfFlightSec)],
      ['Bi-elliptic flight time', fmtDur(cmp.biElliptic.timeOfFlightSec)],
      ['Plane change ' + num(a.deltaIRad / O.RAD, 1) + ' deg', num(a.planeChangeDv, 1) + ' m/s'],
      ['Mass ratio (Isp ' + num(a.ispSec, 0) + ' s)', num(a.propellant.massRatio, 3) + ' m0/mf'],
      ['Propellant fraction', num(100 * a.propellant.propellantFraction, 2) + ' %']
    ];
    var box = $('lab-metrics'); clear(box);
    metrics.forEach(function (m) {
      var item = html('div', 'verification-item');
      item.appendChild(html('span', null, m[0]));
      item.appendChild(html('strong', null, m[1]));
      box.appendChild(item);
    });

    var rows = [
      ['Hohmann burn 1 (r1)', num(cmp.hohmann.dv1, 2), 'departure', fmtDur(cmp.hohmann.timeOfFlightSec)],
      ['Hohmann burn 2 (r2)', num(cmp.hohmann.dv2, 2), 'arrival', '-'],
      ['Bi-elliptic burn 1 (r1)', num(cmp.biElliptic.dv1, 2), 'departure', fmtDur(cmp.biElliptic.timeOfFlightSec)],
      ['Bi-elliptic burn 2 (rb)', num(cmp.biElliptic.dv2, 2), 'remote apsis ' + compact(a.rb, 2), '-'],
      ['Bi-elliptic burn 3 (r2)', num(cmp.biElliptic.dv3, 2), 'arrival', '-'],
      ['Winner total', num(a.bestTotalDv, 2), a.winner, '-']
    ];
    renderTable('lab-burn-table', ['Burn', 'dv (m/s)', 'Role', 'Flight time'], rows);
  }

  /* ---------------- Geometry panel ---------------- */

  function arcPath(cx, cy, scale, rp, ra, nu0, nu1, steps, inward) {
    var a = (rp + ra) / 2, e = Math.abs(ra - rp) / (ra + rp);
    var pts = [];
    for (var i = 0; i <= steps; i++) {
      var nu = nu0 + (nu1 - nu0) * i / steps;
      var r = a * (1 - e * e) / (1 + e * Math.cos(nu));
      var s = scale(r);
      pts.push([cx + s * Math.cos(nu), cy + s * Math.sin(nu)]);
    }
    return pts.map(function (p, i) {
      return (i === 0 ? 'M' : 'L') + p[0].toFixed(2) + ' ' + p[1].toFixed(2);
    }).join(' ');
  }

  function renderGeometry(a) {
    var svg = $('lab-geometry-svg');
    if (!svg) return;
    clear(svg);
    var W = 440, H = 300, cx = W / 2, cy = H / 2 + 4;
    var maxR = a.rb;
    var RMAX = 132;
    var scale = function (r) { return RMAX * Math.sqrt(r / maxR); };
    var r1s = scale(a.r1), r2s = scale(a.r2), rbs = scale(a.rb);

    for (var g = 20; g <= RMAX; g += 20) {
      svg.appendChild(el('circle', { cx: cx, cy: cy, r: g, 'class': 'gridline', fill: 'none' }));
    }
    svg.appendChild(el('circle', { cx: cx, cy: cy, r: Math.max(6, r1s * 0.08), 'class': 'planet-dot', fill: 'var(--planet)', stroke: 'var(--planet-rim)' }));

    svg.appendChild(el('circle', { cx: cx, cy: cy, r: r1s, 'class': 'orbit-ring', fill: 'none', stroke: 'var(--series-3)' }));
    svg.appendChild(el('circle', { cx: cx, cy: cy, r: r2s, 'class': 'orbit-ring', fill: 'none', stroke: 'var(--series-4)' }));
    if (a.rb > a.r2 * 1.001) {
      svg.appendChild(el('circle', { cx: cx, cy: cy, r: rbs, 'class': 'orbit-ring faint', fill: 'none', stroke: 'var(--series-2)', 'stroke-dasharray': '3 5' }));
    }

    /* Hohmann: depart r1 at +x, arrive r2 at -x. */
    var rp = Math.min(a.r1, a.r2), ra = Math.max(a.r1, a.r2);
    var hD = arcPath(cx, cy, scale, rp, ra, 0, Math.PI, 72);
    var hPath = el('path', { d: hD, fill: 'none', stroke: 'var(--series-1)', 'stroke-width': '2', 'class': 'transfer-arc' });
    svg.appendChild(hPath);

    /* Bi-elliptic legs through the remote apsis at -rb. */
    var l1 = el('path', {
      d: arcPath(cx, cy, scale, a.r1, a.rb, 0, Math.PI, 90),
      fill: 'none', stroke: 'var(--series-2)', 'stroke-width': '1.6', 'stroke-dasharray': '6 4', 'class': 'transfer-arc'
    });
    var l2 = el('path', {
      d: arcPath(cx, cy, scale, a.r2, a.rb, Math.PI, 2 * Math.PI, 90),
      fill: 'none', stroke: 'var(--series-2)', 'stroke-width': '1.6', 'stroke-dasharray': '6 4', 'class': 'transfer-arc'
    });
    svg.appendChild(l1); svg.appendChild(l2);

    function burn(x, y, color, label) {
      svg.appendChild(el('circle', { cx: x, cy: y, r: 4.2, fill: color, stroke: 'var(--page)', 'stroke-width': '1.5', 'class': 'burn-dot' }));
      if (label) svg.appendChild(el('text', { x: x, y: y - 9, 'text-anchor': 'middle', 'class': 'direct-label' }, label));
    }
    burn(cx + r1s, cy, 'var(--series-1)', 'B1');
    burn(cx - r2s, cy, 'var(--series-1)', 'B2');
    burn(cx - rbs, cy, 'var(--series-2)', 'B2rb');
    burn(cx + r2s, cy, 'var(--series-2)', 'B3');

    renderLegend('lab-geometry-legend', [
      { label: 'r1 parking', color: SERIES[2], rect: true },
      { label: 'r2 target', color: SERIES[3], rect: true },
      { label: 'Hohmann', color: SERIES[0] },
      { label: 'Bi-elliptic legs', color: SERIES[1], dashed: true }
    ]);

    var hit = el('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent', 'class': 'mark-hit', tabindex: '-1' });
    svg.appendChild(hit);
    hit.addEventListener('mousemove', function (ev) {
      var pt = chartPoint(svg, ev, W, H);
      var d = Math.sqrt((pt[0] - cx) * (pt[0] - cx) + (pt[1] - cy) * (pt[1] - cy));
      var shown = [a.r1, a.r2, a.rb].map(function (r) { return { r: r, s: scale(r) }; })
        .sort(function (u, v) { return Math.abs(u.s - d) - Math.abs(v.s - d); })[0];
      var name = shown.r === a.r1 ? 'Parking orbit r1' : shown.r === a.r2 ? 'Target orbit r2' : 'Remote apsis rb';
      showTooltip('lab-geometry-tooltip', pt[0], pt[1], name, [
        { label: 'Radius', value: compact(shown.r, 3) },
        { label: 'Display scale', value: 'square-root' }
      ]);
    });
    hit.addEventListener('mouseleave', function () { hideTooltip('lab-geometry-tooltip'); });

    var readout = $('lab-geometry-readout');
    clear(readout);
    [['r1', a.r1], ['r2', a.r2], ['rb', a.rb]].forEach(function (pair) {
      var item = html('span', 'readout-chip');
      item.appendChild(html('strong', null, pair[0] + ' = ' + compact(pair[1], 2)));
      readout.appendChild(item);
    });
    var note = html('span', 'readout-chip');
    note.appendChild(html('strong', null, 'square-root radius scale'));
    readout.appendChild(note);
  }

  /* ---------------- Curve chart ---------------- */

  var CHART = { W: 760, H: 320, x0: 58, x1: 736, y0: 18, y1: 274, yMax: 0.8 };

  function chartX(ratio) { return CHART.x0 + (ratio - RATIO_MIN) / (RATIO_MAX - RATIO_MIN) * (CHART.x1 - CHART.x0); }
  function chartInv(x) { return RATIO_MIN + (x - CHART.x0) / (CHART.x1 - CHART.x0) * (RATIO_MAX - RATIO_MIN); }
  function chartY(dv) { return CHART.y1 - clamp(dv / CHART.yMax, 0, 1.02) * (CHART.y1 - CHART.y0); }

  function curvePath(xs, ys) {
    return xs.map(function (x, i) {
      return (i === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + ys[i].toFixed(2);
    }).join(' ');
  }

  function inspectorText(a, ratio) {
    var h = TL.hohmannNormalized(ratio);
    var b = TL.biEllipticNormalized(ratio, a.alpha);
    var p = TL.biParabolicNormalized(ratio);
    var who = b < h ? 'bi-elliptic' : 'Hohmann';
    return 'r2/r1 = ' + num(ratio, 2) + '  |  Hohmann ' + num(h, 4) +
      '  |  bi-elliptic (rb ' + num(a.alpha, 2) + 'x r2) ' + num(b, 4) +
      '  |  bi-parabolic ' + num(p, 4) + ' dv/v1  |  ' + who + ' lower';
  }

  function renderChart(a) {
    var svg = $('lab-chart-svg');
    if (!svg) return;
    clear(svg);
    var data = TL.transferCurve({ ratioMin: RATIO_MIN, ratioMax: RATIO_MAX, samples: 160, alpha: a.alpha });
    var xs = data.ratios.map(chartX);

    [0, 0.2, 0.4, 0.6, 0.8].forEach(function (v) {
      var y = chartY(v);
      svg.appendChild(el('line', { x1: CHART.x0, x2: CHART.x1, y1: y, y2: y, 'class': 'gridline' }));
      svg.appendChild(el('text', { x: CHART.x0 - 8, y: y + 4, 'text-anchor': 'end', 'class': 'axis-tick' }, v.toFixed(1)));
    });
    [2, 5, 10, 15, 20, 25].forEach(function (r) {
      var x = chartX(r);
      svg.appendChild(el('line', { x1: x, x2: x, y1: CHART.y1, y2: CHART.y1 + 6, 'class': 'baseline' }));
      svg.appendChild(el('text', { x: x, y: CHART.y1 + 20, 'text-anchor': 'middle', 'class': 'axis-tick' }, String(r)));
    });
    svg.appendChild(el('line', { x1: CHART.x0, x2: CHART.x1, y1: CHART.y1, y2: CHART.y1, 'class': 'baseline' }));
    svg.appendChild(el('line', { x1: CHART.x0, x2: CHART.x0, y1: CHART.y0, y2: CHART.y1, 'class': 'baseline' }));
    svg.appendChild(el('text', { x: (CHART.x0 + CHART.x1) / 2, y: CHART.H - 6, 'text-anchor': 'middle', 'class': 'axis-title' }, 'radius ratio r2 / r1'));
    svg.appendChild(el('text', { x: CHART.x0, y: CHART.y0 - 4, 'class': 'axis-title dv-axis-title' }, 'dv / v1'));

    /* 11.94 crossover marker. */
    var xc = chartX(data.crossover);
    svg.appendChild(el('line', { x1: xc, x2: xc, y1: CHART.y0, y2: CHART.y1, 'class': 'crossover-line', stroke: 'var(--series-4)', 'stroke-dasharray': '4 4', 'stroke-width': '1.4' }));
    svg.appendChild(el('text', { x: xc, y: CHART.y0 - 4, 'text-anchor': 'middle', 'class': 'crossover-label' },
      'crossover ' + data.crossover.toFixed(2)));

    var hPath = el('path', { d: curvePath(xs, data.hohmann.map(chartY)), fill: 'none', stroke: 'var(--series-1)', 'stroke-width': '2.4', 'class': 'curve curve-hohmann' });
    var bPath = el('path', { d: curvePath(xs, data.biElliptic.map(chartY)), fill: 'none', stroke: 'var(--series-2)', 'stroke-width': '2', 'stroke-dasharray': '7 4', 'class': 'curve curve-bielliptic' });
    var pPath = el('path', { d: curvePath(xs, data.biParabolic.map(chartY)), fill: 'none', stroke: 'var(--series-3)', 'stroke-width': '1.8', 'stroke-dasharray': '2 4', 'class': 'curve curve-biparabolic' });
    svg.appendChild(pPath); svg.appendChild(bPath); svg.appendChild(hPath);

    /* Markers on the current mission ratio. */
    var mr = clamp(a.ratio, RATIO_MIN, RATIO_MAX);
    var mx = chartX(mr);
    var hY = chartY(TL.hohmannNormalized(mr)), bY = chartY(TL.biEllipticNormalized(mr, a.alpha));
    svg.appendChild(el('circle', { cx: mx, cy: hY, r: 4.5, fill: 'var(--series-1)', 'class': 'mission-dot' }));
    svg.appendChild(el('circle', { cx: mx, cy: bY, r: 4.5, fill: 'var(--series-2)', 'class': 'mission-dot' }));

    /* Cursor. */
    lab.cursorRatio = clamp(lab.cursorRatio, RATIO_MIN, RATIO_MAX);
    var cxr = chartX(lab.cursorRatio);
    svg.appendChild(el('line', { x1: cxr, x2: cxr, y1: CHART.y0, y2: CHART.y1, 'class': 'cursor-line', stroke: 'var(--text-muted)', 'stroke-width': '1' }));
    var chY = chartY(TL.hohmannNormalized(lab.cursorRatio));
    var cbY = chartY(TL.biEllipticNormalized(lab.cursorRatio, a.alpha));
    var cpY = chartY(TL.biParabolicNormalized(lab.cursorRatio));
    svg.appendChild(el('circle', { cx: cxr, cy: chY, r: 3.4, fill: 'var(--series-1)' }));
    svg.appendChild(el('circle', { cx: cxr, cy: cbY, r: 3.4, fill: 'var(--series-2)' }));
    svg.appendChild(el('circle', { cx: cxr, cy: cpY, r: 3.4, fill: 'var(--series-3)' }));

    var hit = el('rect', { x: CHART.x0, y: CHART.y0, width: CHART.x1 - CHART.x0, height: CHART.y1 - CHART.y0, fill: 'transparent', 'class': 'mark-hit', tabindex: '0', role: 'slider', 'aria-label': 'Radius ratio cursor', 'aria-valuemin': String(RATIO_MIN), 'aria-valuemax': String(RATIO_MAX), 'aria-valuenow': lab.cursorRatio.toFixed(2) });
    svg.appendChild(hit);
    function commit(r) {
      lab.cursorRatio = clamp(r, RATIO_MIN, RATIO_MAX);
      hit.setAttribute('aria-valuenow', lab.cursorRatio.toFixed(2));
      renderCursorOnly(a);
      $('lab-chart-inspector').textContent = inspectorText(a, lab.cursorRatio);
    }
    hit.addEventListener('mousemove', function (ev) {
      var pt = chartPoint(svg, ev, CHART.W, CHART.H);
      var r = clamp(chartInv(pt[0]), RATIO_MIN, RATIO_MAX);
      showTooltip('lab-chart-tooltip', pt[0], pt[1], 'r2/r1 = ' + num(r, 2), [
        { label: 'Hohmann', value: num(TL.hohmannNormalized(r), 4) + ' v1', color: SERIES[0] },
        { label: 'Bi-elliptic', value: num(TL.biEllipticNormalized(r, a.alpha), 4) + ' v1', color: SERIES[1] },
        { label: 'Bi-parabolic', value: num(TL.biParabolicNormalized(r), 4) + ' v1', color: SERIES[2] },
        { label: 'Crossover', value: num(data.crossover, 4), color: SERIES[3] }
      ]);
    });
    hit.addEventListener('mouseleave', function () { hideTooltip('lab-chart-tooltip'); });
    hit.addEventListener('click', function (ev) {
      var pt = chartPoint(svg, ev, CHART.W, CHART.H);
      commit(chartInv(pt[0]));
    });
    hit.addEventListener('keydown', function (ev) {
      var step = 0.05;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') { commit(lab.cursorRatio - step); ev.preventDefault(); }
      else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') { commit(lab.cursorRatio + step); ev.preventDefault(); }
      else if (ev.key === 'PageDown') { commit(lab.cursorRatio - 0.5); ev.preventDefault(); }
      else if (ev.key === 'PageUp') { commit(lab.cursorRatio + 0.5); ev.preventDefault(); }
      else if (ev.key === 'Home') { commit(RATIO_MIN); ev.preventDefault(); }
      else if (ev.key === 'End') { commit(RATIO_MAX); ev.preventDefault(); }
    });

    renderLegend('lab-chart-legend', [
      { label: 'Hohmann', color: SERIES[0] },
      { label: 'Bi-elliptic (rb = ' + num(a.alpha, 2) + ' r2)', color: SERIES[1], dashed: true },
      { label: 'Bi-parabolic limit', color: SERIES[2], dashed: true },
      { label: '11.94 crossover', color: SERIES[3], dashed: true }
    ]);

    $('lab-chart-inspector').textContent = inspectorText(a, lab.cursorRatio);

    var rows = [];
    for (var i = 0; i < data.ratios.length; i += 10) {
      rows.push([num(data.ratios[i], 2), num(data.hohmann[i], 4), num(data.biElliptic[i], 4), num(data.biParabolic[i], 4)]);
    }
    renderTable('lab-curve-table', ['r2/r1', 'Hohmann dv/v1', 'Bi-elliptic dv/v1', 'Bi-parabolic dv/v1'], rows);
  }

  /* Cursor movement re-renders the chart; the draw is small (3 x 160 pts). */
  function renderCursorOnly(a) { renderChart(a); }

  /* ---------------- Audit, bookmark, self-tests ---------------- */

  function writeDigest(msg) { $('lab-digest-out').textContent = msg; }

  function doExport(kind) {
    var a = analysis();
    var stamp = a.id.replace(/[^a-z0-9-]/g, '');
    if (kind === 'json') {
      var text = TL.exportAuditJson(a);
      lab.lastExport = text; lab.lastExportName = 'orbitlab-audit-' + stamp + '.json';
      downloadFile(lab.lastExportName, text, 'application/json');
    } else if (kind === 'csv') {
      var csv = TL.exportAuditCsv(a);
      lab.lastExport = csv; lab.lastExportName = 'orbitlab-audit-' + stamp + '.csv';
      downloadFile(lab.lastExportName, csv, 'text/csv');
    } else {
      var md = TL.exportAuditMarkdown(a);
      lab.lastExport = md; lab.lastExportName = 'orbitlab-audit-' + stamp + '.md';
      downloadFile(lab.lastExportName, md, 'text/markdown');
    }
    writeDigest('Exported ' + lab.lastExportName + '. Verify its digest below.');
  }

  function verifyExport() {
    if (!lab.lastExport) { writeDigest('Nothing exported yet in this session.'); return; }
    if (lab.lastExportName && lab.lastExportName.slice(-5) === '.json') {
      var res = TL.verifyAuditJson(lab.lastExport);
      writeDigest(res.ok
        ? 'Digest verified: ' + res.expected.slice(0, 24) + '… matches the exported payload.'
        : 'Verification failed: ' + (res.error || ('expected ' + res.expected + ', found ' + res.found)));
    } else {
      var payload = TL.auditPayload(analysis());
      var digest = TL.digestPayload(payload);
      var embedded = lab.lastExport.indexOf(digest) >= 0;
      writeDigest(embedded
        ? 'Digest ' + digest.slice(0, 24) + '… is embedded and matches the recomputed payload.'
        : 'Embedded digest missing or stale: export again after changing controls.');
    }
  }

  function tamperDemo() {
    if (!lab.lastExport) doExport('json');
    if (lab.lastExportName && lab.lastExportName.slice(-5) !== '.json') doExport('json');
    var text = lab.lastExport;
    var i = text.indexOf('"totalDvMps":');
    if (i < 0) { writeDigest('Tamper anchor missing.'); return; }
    var tampered = text.slice(0, i + 15) + (text[i + 15] === '9' ? '8' : '9') + text.slice(i + 16);
    var res = TL.verifyAuditJson(tampered);
    writeDigest(res.ok
      ? 'Tamper went undetected (unexpected).'
      : 'Single-digit edit detected: expected digest ' + res.expected.slice(0, 16) + '…, file claims ' + res.found.slice(0, 16) + '…');
  }

  function bookmarkHash() {
    return TL.encodeBookmark({ m: lab.missionId, r: lab.ratio, b: lab.alpha, i: lab.inclDeg, s: lab.ispSec });
  }

  function writeBookmark() {
    var hash = bookmarkHash();
    var loc = window.location;
    if (window.history && window.history.replaceState) {
      try { window.history.replaceState(null, '', hash); } catch (e) { if (loc) loc.hash = hash; }
    } else if (loc) { loc.hash = hash; }
    var out = $('lab-bookmark-out');
    out.textContent = 'Bookmark ' + hash + '.';
    if (window.navigator && window.navigator.clipboard && window.navigator.clipboard.writeText) {
      try {
        var write = window.navigator.clipboard.writeText(hash);
        if (write && typeof write.then === 'function') {
          write.then(function () {
            if (out.textContent === 'Bookmark ' + hash + '.') out.textContent = 'Bookmark ' + hash + '. Copied to clipboard.';
          }, function () {});
        }
      } catch (e2) { }
    }
  }

  function applyBookmark() {
    var loc = window.location;
    if (!loc || typeof loc.hash !== 'string') return false;
    var state = TL.decodeBookmark(loc.hash);
    if (!state) return false;
    if (state.m && profile(state.m)) applyProfile(state.m);
    else if (state.m) lab.missionId = 'custom';
    if (state.r !== undefined) { lab.ratio = state.r; lab.cursorRatio = state.r; }
    if (state.b !== undefined) lab.alpha = state.b;
    if (state.i !== undefined) lab.inclDeg = state.i;
    if (state.s !== undefined) lab.ispSec = state.s;
    return true;
  }

  function runSelfTests() {
    var list = $('lab-test-list');
    clear(list);
    var results = TL.selfTests();
    var passed = 0;
    results.forEach(function (r) {
      if (r.passed) passed++;
      var item = html('li', 'selftest-item ' + (r.passed ? 'pass' : 'fail'));
      item.appendChild(html('span', 'selftest-badge', r.passed ? 'PASS' : 'FAIL'));
      item.appendChild(html('span', 'selftest-name', r.name));
      item.appendChild(html('span', 'selftest-detail', r.detail));
      list.appendChild(item);
    });
    var summary = html('li', 'selftest-item summary ' + (passed === results.length ? 'pass' : 'fail'));
    summary.appendChild(html('span', 'selftest-badge', passed + '/' + results.length));
    summary.appendChild(html('span', 'selftest-name', passed === results.length ? 'All physics checks green' : 'Investigate failed checks'));
    summary.appendChild(html('span', 'selftest-detail', 'same battery as the shipped Node suite'));
    list.appendChild(summary);
  }

  /* ---------------- Wiring ---------------- */

  function syncControls() {
    $('lab-mission').value = profile(lab.missionId) ? lab.missionId : 'custom';
    $('lab-ratio').value = String(clamp(lab.ratio, 1.1, 25));
    $('lab-ratio-out').textContent = num(lab.ratio, 2);
    $('lab-alpha').value = String(clamp(lab.alpha, 1, 10));
    $('lab-alpha-out').textContent = num(lab.alpha, 2) + ' x r2';
    $('lab-incl').value = String(lab.inclDeg);
    $('lab-incl-out').textContent = num(lab.inclDeg, 1) + ' deg';
    $('lab-isp').value = String(lab.ispSec);
    $('lab-isp-out').textContent = num(lab.ispSec, 0) + ' s';
  }

  function renderAll() {
    var a = analysis();
    renderComparator(a);
    renderGeometry(a);
    renderChart(a);
  }

  function markCustom() {
    if (lab.missionId !== 'custom') lab.missionId = 'custom';
    var sel = $('lab-mission');
    if (sel.value !== 'custom') sel.value = 'custom';
  }

  function bindEvents() {
    var sel = $('lab-mission');
    var customOpt = html('option', null, 'Custom transfer');
    customOpt.value = 'custom';
    sel.appendChild(customOpt);
    TL.MISSION_PROFILES.forEach(function (p) {
      var opt = html('option', null, p.name);
      opt.value = p.id;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', function () {
      if (this.value === 'custom') { lab.missionId = 'custom'; }
      else applyProfile(this.value);
      syncControls(); renderAll();
    });

    $('lab-ratio').addEventListener('input', function () {
      lab.ratio = Number(this.value); lab.cursorRatio = lab.ratio; markCustom();
      $('lab-ratio-out').textContent = num(lab.ratio, 2);
      renderAll();
    });
    $('lab-alpha').addEventListener('input', function () {
      lab.alpha = Number(this.value); markCustom();
      $('lab-alpha-out').textContent = num(lab.alpha, 2) + ' x r2';
      renderAll();
    });
    $('lab-incl').addEventListener('input', function () {
      lab.inclDeg = Number(this.value); markCustom();
      $('lab-incl-out').textContent = num(lab.inclDeg, 1) + ' deg';
      renderAll();
    });
    $('lab-isp').addEventListener('input', function () {
      lab.ispSec = Number(this.value); markCustom();
      $('lab-isp-out').textContent = num(lab.ispSec, 0) + ' s';
      renderAll();
    });

    $('lab-export-json').addEventListener('click', function () { doExport('json'); });
    $('lab-export-csv').addEventListener('click', function () { doExport('csv'); });
    $('lab-export-md').addEventListener('click', function () { doExport('md'); });
    $('lab-verify-export').addEventListener('click', verifyExport);
    $('lab-tamper-demo').addEventListener('click', tamperDemo);
    $('lab-bookmark').addEventListener('click', writeBookmark);
    $('lab-run-tests').addEventListener('click', runSelfTests);

    if (window.addEventListener) {
      window.addEventListener('hashchange', function () {
        if (applyBookmark()) { syncControls(); renderAll(); }
      });
    }
  }

  applyBookmark();
  bindEvents();
  syncControls();
  renderAll();
})();
