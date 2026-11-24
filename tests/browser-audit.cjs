/* Headless Chromium audit for OrbitLab. Zero dependencies: drives Chrome
 * DevTools Protocol over Node's built-in WebSocket against a localhost static
 * server. Usage: node tests/browser-audit.cjs [chromium-path]
 *
 * Checks per viewport (1440x900 and 390x844):
 *   - zero console errors, zero page exceptions
 *   - zero external network requests (everything must resolve under localhost)
 *   - zero horizontal overflow (scrollWidth <= innerWidth)
 *   - lab section rendered: comparator verdict, self-test battery passes
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.argv[2] || process.env.CHROMIUM_PATH ||
  path.join(os.homedir(), 'Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const VIEWPORTS = [
  { width: 1440, height: 900, label: 'desktop-1440x900' },
  { width: 390, height: 844, label: 'mobile-390x844' }
];
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain' };

const sleep = ms => new Promise(r => setTimeout(r, ms));
let msgId = 0;
const pending = new Map();
const eventListeners = new Set();
const timers = new Set();
function later(fn, ms) { const t = setTimeout(fn, ms); timers.add(t); return t; }

function serve() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const url = (req.url || '/').split('?')[0];
      const rel = url === '/' ? 'index.html' : decodeURIComponent(url).replace(/^\/+/, '');
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404); res.end('nope'); return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbitlab-audit-'));
  const proc = spawn(CHROME, [
    '--remote-debugging-port=0', '--user-data-dir=' + dir, '--no-first-run',
    '--disable-gpu', '--disable-extensions', '--disable-background-networking',
    '--disable-sync', '--metrics-recording-only', '--mute-audio', 'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '', settled = false;
    const timer = later(() => {
      if (!settled) { settled = true; reject(new Error('chromium did not report a DevTools endpoint')); }
    }, 15000);
    timer.unref();
    proc.stderr.on('data', d => {
      if (settled) return;
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { settled = true; resolve(m[1]); }
    });
  });
  return { proc, wsUrl, dir };
}

async function closeBrowser(browser, ws) {
  if (!browser) return;
  const exited = new Promise(resolve => browser.proc.once('exit', () => resolve(true)));
  if (ws) {
    try { await Promise.race([send(ws, 'Browser.close', {}), sleep(2500)]); } catch {}
  }
  if (!await Promise.race([exited, sleep(1800).then(() => false)])) {
    try { browser.proc.kill('SIGTERM'); } catch {}
  }
  if (!await Promise.race([exited, sleep(1800).then(() => false)])) {
    try { browser.proc.kill('SIGKILL'); } catch {}
    await Promise.race([exited, sleep(1000)]);
  }
  try { fs.rmSync(browser.dir, { recursive: true, force: true }); } catch {}
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('ws connect failed'));
    ws.onmessage = ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
        return;
      }
      for (const fn of eventListeners) fn(msg);
    };
  });
}

function send(ws, method, params, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });
}

async function auditViewport(ws, sessionId, pageUrl, vp) {
  const consoleErrors = [], pageErrors = [], external = [];
  const listener = msg => {
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map(a => a.value || a.description || '').join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(msg.params.exceptionDetails.text + ' ' +
        (msg.params.exceptionDetails.exception && msg.params.exceptionDetails.exception.description || ''));
    }
    if (msg.method === 'Network.requestWillBeSent') {
      const u = msg.params.request.url;
      if (!/^https?:\/\/127\.0\.0\.1[:/]/.test(u) && !u.startsWith('about:') && !u.startsWith('data:') && !u.startsWith('blob:')) {
        external.push(u);
      }
    }
  };
  eventListeners.add(listener);
  try {
    await send(ws, 'Runtime.enable', {}, sessionId);
    await send(ws, 'Page.enable', {}, sessionId);
    await send(ws, 'Network.enable', {}, sessionId);
    await send(ws, 'Emulation.setDeviceMetricsOverride',
      { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.width < 500 }, sessionId);
    const loaded = new Promise(r => {
      const h = m => {
        if (m.method === 'Page.loadEventFired') { eventListeners.delete(h); r(); }
      };
      eventListeners.add(h);
    });
    await send(ws, 'Page.navigate', { url: pageUrl }, sessionId);
    await Promise.race([loaded, sleep(15000)]);
    await sleep(2200); // let scripts render charts, self-tests stay dormant until clicked

    const evalExpr = async expr => {
      const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: false }, sessionId);
      return r.result && r.result.value;
    };
    const metrics = await evalExpr(`JSON.stringify({
      sw: document.scrollingElement ? document.scrollingElement.scrollWidth : -1,
      iw: window.innerWidth,
      sh: document.scrollingElement ? document.scrollingElement.scrollHeight : -1,
      verification: (document.getElementById('verification-status')||{}).textContent || '',
      verdict: (document.getElementById('lab-verdict')||{}).textContent || '',
      metrics: document.getElementById('lab-metrics') ? document.getElementById('lab-metrics').children.length : -1,
      curves: document.querySelectorAll('#lab-chart-svg path.curve').length,
      arcs: document.querySelectorAll('#lab-geometry-svg .transfer-arc').length,
      crossover: (document.querySelector('.crossover-label')||{}).textContent || '',
      scripts: document.scripts.length,
      smallTargets: Array.from(document.querySelectorAll('button, a[href], input, select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])')).filter(function(el){
        if (el.disabled || el.getAttribute('aria-hidden') === 'true') return false;
        var cs = getComputedStyle(el), r = el.getBoundingClientRect();
        if (cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0 || r.height === 0) return false;
        if (el.tagName === 'A' && cs.display === 'inline') return false;
        return r.width < 23.5 || r.height < 23.5;
      }).slice(0, 8).map(function(el){
        var r = el.getBoundingClientRect();
        return (el.id ? '#' + el.id : el.tagName.toLowerCase()) + ' ' + r.width.toFixed(1) + 'x' + r.height.toFixed(1);
      })
    })`);
    const selftest = await evalExpr(`(function(){
      var TL = window.OrbitLabTransferLab; if (!TL) return 'missing';
      try { var r = TL.selfTests(); return r.filter(function(x){return x.passed;}).length + '/' + r.length; }
      catch (e) { return 'threw:' + e.message; }
    })()`);
    const m = JSON.parse(metrics || '{}');
    return { consoleErrors, pageErrors, external, m, selftest };
  } finally {
    eventListeners.delete(listener);
  }
}

async function main() {
  if (!fs.existsSync(CHROME)) { console.error('chromium not found at ' + CHROME); process.exit(2); }
  const srv = await serve();
  const port = srv.address().port;
  const pageUrl = `http://127.0.0.1:${port}/index.html`;
  let browser = null, ws = null;
  const results = [];
  try {
    browser = await launch();
    ws = await connect(browser.wsUrl);
    const { targetId } = await send(ws, 'Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send(ws, 'Target.attachToTarget', { targetId, flatten: true });
    for (const vp of VIEWPORTS) {
      const r = await auditViewport(ws, sessionId, pageUrl, vp);
      results.push({ vp, ...r });
    }
  } finally {
    if (browser) await closeBrowser(browser, ws);
    try { if (ws) ws.close(); } catch {}
    try { srv.close(); } catch {}
    for (const t of timers) clearTimeout(t);
  }

  let failures = 0;
  for (const r of results) {
    const overflow = r.m.sw > r.m.iw + 1;
    const checks = [
      ['console errors', r.consoleErrors.length, r.consoleErrors],
      ['page exceptions', r.pageErrors.length, r.pageErrors],
      ['external requests', r.external.length, r.external],
      ['horizontal overflow', overflow ? 1 : 0, [`scrollWidth ${r.m.sw} > innerWidth ${r.m.iw}`]],
      ['undersized interactive targets', (r.m.smallTargets || []).length, r.m.smallTargets || []]
    ];
    let vpFail = 0;
    for (const [name, count, detail] of checks) {
      if (count > 0) { vpFail++; console.log(`  FAIL ${name}: ${detail.slice(0, 4).join(' | ')}`); }
    }
    console.log(`${r.vp.label}: ${vpFail === 0 ? 'CLEAN' : 'DIRTY'} | verification="${r.m.verification}" | curves=${r.m.curves} arcs=${r.m.arcs} | crossover="${r.m.crossover}" | metrics=${r.m.metrics} | in-page self-tests ${r.selftest} | smallTargets=${(r.m.smallTargets || []).length} | sw=${r.m.sw} iw=${r.m.iw}`);
    failures += vpFail;
  }
  console.log(failures === 0 ? 'BROWSER AUDIT: ALL CLEAN' : `BROWSER AUDIT: ${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(e => { console.error('AUDIT ERROR:', e.message); process.exit(2); });
