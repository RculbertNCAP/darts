/* ============================================================
   Camera scoring screen, V1
   - Live preview, 4-point calibration with a projected wire overlay and a loupe.
   - Dart tracking by frame differencing on the board area (vision.js tracker):
     a dart lands -> score it; darts pulled out -> fill misses, next player.
   - With an ONNX model loaded: the new dart is found by the detector and scored
     through the calibration. Darts near a wire or with low confidence are flagged
     and offer one-tap alternatives.
   - Without a model: the frame freezes on a zoomed crop and one tap on the tip
     scores the dart (and makes a precise training label).
   - Every dart is logged (before/after board crops, calibration, detections, final
     score after any Fix) to IndexedDB, exported as a zip with YOLO labels.
   - Drift check against patches outside the double ring, one-tap re-align.
   Talks to the game only through window.DartsGame.
   ============================================================ */
(function () {
  'use strict';
  const S = window.DartsScoring, V = window.DartsVision, Z = window.DartsZip;
  const CFG = {
    roi: 128, thr: 22, tick: 125, flagMm: 2, flagConf: 0.5, autoMinConf: 0.45, cropMax: 1024, jpegQ: 0.85,
    keepEvery: 5, driftPx: 4, driftEveryMs: 4000, inSize: 800,
    ort: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/',
  };
  const CAL_NAMES = ['5|20', '17|3', '8|11', '13|6'];
  const VERSION = 'camera V2';
  // where darts go: the developer test run while it is open, otherwise the game
  const game = () => (window.DartsTest && window.DartsTest.active) ? window.DartsTest : window.DartsGame;
  const say = m => (window.toast ? window.toast(m) : console.log(m));
  const r1 = v => Math.round(v * 10) / 10;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const C = {
    open: false, mode: 'off', stream: null, video: null, vw: 0, vh: 0,
    cal: null, cm: null, crop: null, view: null,
    prev: null, stable: null, empty: null, tracker: null, timer: null, diag: null,
    lastAfter: null, turn: null, turnN: 0, pending: [], tapItem: null, clearPending: false, chain: Promise.resolve(),
    model: null, modelName: null, ep: null, modelErr: null,
    session: null, shotN: 0, index: new Map(), last: null,
    driftRef: null, drift: null, lastDriftT: 0, drag: null, wake: null, raf: 0, zoomOut: false,
    straight: localStorage.getItem('darts-straight') !== '0', // tap on a straightened board (20 at the top)
    beforeFrame: null, found: null, finding: false, // built-in scorer: full frame before the next dart; last board-finder result
  };
  function saveIndex() { try { localStorage.setItem('darts-camidx', JSON.stringify([...C.index].slice(-600))); } catch (e) { } }
  try { const a = JSON.parse(localStorage.getItem('darts-camidx') || '[]'); if (Array.isArray(a)) C.index = new Map(a); } catch (e) { }
  const newTurn = () => ({ id: ++C.turnN, darts: [], turnsAt: null, shots: [] });

  /* ---------------- DOM ---------------- */
  const css = `
  #cam{position:fixed;inset:0;z-index:30;background:#07090c;color:var(--ink,#eef1f5);display:none;grid-template-rows:auto minmax(0,1fr) auto;font:15px/1.4 var(--body,system-ui)}
  #cam.on{display:grid}
  #cam header{display:flex;align-items:center;gap:8px;padding:max(8px,env(safe-area-inset-top)) 12px 6px}
  #cam header h2{flex:1;margin:0;font:800 20px var(--display,sans-serif);letter-spacing:.06em;text-transform:uppercase}
  #cam .stage{position:relative;display:flex;align-items:center;justify-content:center;min-height:0;overflow:hidden;touch-action:none}
  #cam canvas.view{max-width:100%;max-height:100%;display:block}
  #cam .ctl{padding:10px 12px max(14px,env(safe-area-inset-bottom));background:var(--panel,#1a2029);border-top:1px solid var(--line,#2f3a49);max-height:46vh;overflow:auto}
  #cam .ctl p{margin:0 0 8px;color:var(--mute,#93a0b2)}
  #cam .ctl p b{color:var(--ink,#eef1f5)}
  #cam .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
  #cam .row .btn{flex:1 1 120px}
  #cam .big{font:900 44px/1 var(--display,sans-serif);letter-spacing:.02em}
  #cam .flag{border:1px solid #f0b429;background:rgba(240,180,41,.12);border-radius:12px;padding:10px;margin-top:8px}
  #cam .flag .row .btn{min-height:54px;font:800 22px var(--display,sans-serif)}
  #cam .drift{border:1px solid var(--accent,#ff5a4f);background:rgba(255,90,79,.12);border-radius:12px;padding:10px;margin-bottom:8px}
  #cam .diag{font:12px ui-monospace,monospace;color:var(--mute,#93a0b2);margin-top:8px}
  #cam ul{margin:0 0 8px;padding-left:20px;color:var(--mute,#93a0b2)}
  #campill{position:fixed;right:12px;bottom:max(12px,env(safe-area-inset-bottom));z-index:25;display:none;border-radius:999px;border:1px solid var(--line,#2f3a49);background:var(--panel2,#232c39);color:var(--ink,#eef1f5);padding:10px 14px;font:600 14px var(--body,system-ui)}
  #campill.on{display:block}
  #campill i{display:inline-block;width:9px;height:9px;border-radius:50%;background:#3fb27f;margin-right:6px}
  #campill.warn i{background:#f0b429}`;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
  const root = document.createElement('div'); root.id = 'cam'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Camera scoring');
  root.innerHTML = `<header><h2>Camera</h2><span class="st" aria-live="polite"></span><button class="btn small" data-c="hide">Back to game</button></header>
    <div class="stage"><canvas class="view" aria-label="Camera view"></canvas></div><div class="ctl"></div>`;
  document.body.appendChild(root);
  const pill = document.createElement('button'); pill.id = 'campill'; pill.innerHTML = '<i></i><span></span>'; document.body.appendChild(pill);
  const view = root.querySelector('canvas.view'), vctx = view.getContext('2d');
  const ctl = root.querySelector('.ctl'), stEl = root.querySelector('.st');
  const roiCv = document.createElement('canvas'); roiCv.width = roiCv.height = CFG.roi;
  const roiCtx = roiCv.getContext('2d', { willReadFrequently: true });
  const smallCv = document.createElement('canvas'), smallCtx = smallCv.getContext('2d', { willReadFrequently: true });
  const detCv = document.createElement('canvas'), detCtx = detCv.getContext('2d', { willReadFrequently: true });

  /* ---------------- drawing helpers ---------------- */
  // drawImage with the source rect clipped to the source (older Safari draws nothing otherwise)
  function drawClipped(ctx, src, sw0, sh0, sx, sy, sw, sh, dx, dy, dw, dh) {
    const kx = dw / sw, ky = dh / sh;
    const x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(sw0, sx + sw), y1 = Math.min(sh0, sy + sh);
    if (x1 <= x0 || y1 <= y0) return;
    ctx.drawImage(src, x0, y0, x1 - x0, y1 - y0, dx + (x0 - sx) * kx, dy + (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
  }
  function gray(ctx, w, h) {
    const d = ctx.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = (d[4 * i] * 77 + d[4 * i + 1] * 150 + d[4 * i + 2] * 29) >> 8;
    return g;
  }
  let roiMask = null;
  function grabRoi(src) {
    const cr = C.crop, n = CFG.roi;
    roiCtx.fillStyle = '#000'; roiCtx.fillRect(0, 0, n, n);
    drawClipped(roiCtx, src || C.video, C.vw, C.vh, cr.x, cr.y, cr.side, cr.side, 0, 0, n, n);
    const g = gray(roiCtx, n, n);
    if (!roiMask) { // board plus number ring only
      roiMask = new Uint8Array(n * n); const c = n / 2, R = n * 0.45;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) roiMask[y * n + x] = Math.hypot(x + .5 - c, y + .5 - c) <= R ? 1 : 0;
    }
    for (let i = 0; i < g.length; i++) if (!roiMask[i]) g[i] = 0;
    return g;
  }
  function shiftGray(g, w, h, dx, dy) {
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = x - dx, sy = y - dy; if (sx >= 0 && sy >= 0 && sx < w && sy < h) o[y * w + x] = g[sy * w + sx]; }
    return o;
  }
  function snapshot() {
    const cv = document.createElement('canvas'); cv.width = C.vw; cv.height = C.vh;
    cv.getContext('2d').drawImage(C.video, 0, 0); return cv;
  }
  function cropOut() { return Math.min(CFG.cropMax, Math.round(C.crop.side)); }
  function cropBlob(src) {
    const o = cropOut(), cv = document.createElement('canvas'); cv.width = cv.height = o;
    const x = cv.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, o, o);
    drawClipped(x, src, C.vw, C.vh, C.crop.x, C.crop.y, C.crop.side, C.crop.side, 0, 0, o, o);
    return new Promise(res => cv.toBlob(b => res(b), 'image/jpeg', CFG.jpegQ));
  }

  /* ---------------- view transform (video px <-> canvas px) ---------------- */
  function fitView() {
    const k = Math.min(1, 1280 / Math.max(C.vw, C.vh));
    const w = Math.round(C.vw * k), h = Math.round(C.vh * k);
    if (view.width !== w || view.height !== h) { view.width = w; view.height = h; }
  }
  function curView() { // source rect shown on the canvas
    if (C.mode === 'tap' && C.tapItem && !C.zoomOut) return C.tapItem.zoom;
    return { x: 0, y: 0, w: C.vw, h: C.vh };
  }
  function viewXf() { // contain-fit of the source rect into the canvas
    const v = curView(), k = Math.min(view.width / v.w, view.height / v.h);
    return { v, k, ox: (view.width - v.w * k) / 2, oy: (view.height - v.h * k) / 2 };
  }
  const toCanvas = (t, p) => [t.ox + (p[0] - t.v.x) * t.k, t.oy + (p[1] - t.v.y) * t.k];
  function fromEvent(e) {
    const b = view.getBoundingClientRect(), t = viewXf();
    const cx = (e.clientX - b.left) / b.width * view.width, cy = (e.clientY - b.top) / b.height * view.height;
    return [t.v.x + (cx - t.ox) / t.k, t.v.y + (cy - t.oy) / t.k];
  }

  function drawBoard(t, alpha) {
    if (!C.cm) return;
    const P = t.board || (p => toCanvas(t, C.cm.toImage(p)));
    vctx.save(); vctx.strokeStyle = `rgba(80,220,255,${alpha})`; vctx.lineWidth = 1.4;
    [6.35, 15.9, 99, 107, 162, 170].forEach(r => {
      vctx.beginPath();
      for (let i = 0; i <= 96; i++) { const a = i / 96 * 2 * Math.PI, q = P([r * Math.sin(a), -r * Math.cos(a)]); i ? vctx.lineTo(q[0], q[1]) : vctx.moveTo(q[0], q[1]); }
      vctx.stroke();
    });
    for (let i = 0; i < 20; i++) {
      const a = (i * 18 - 9) * Math.PI / 180, p0 = P([15.9 * Math.sin(a), -15.9 * Math.cos(a)]), p1 = P([170 * Math.sin(a), -170 * Math.cos(a)]);
      vctx.beginPath(); vctx.moveTo(p0[0], p0[1]); vctx.lineTo(p1[0], p1[1]); vctx.stroke();
    }
    vctx.fillStyle = `rgba(80,220,255,${alpha})`; vctx.font = `700 ${Math.round(14 * view.width / 640)}px system-ui`; vctx.textAlign = 'center';
    for (let i = 0; i < 20; i++) { const a = i * 18 * Math.PI / 180, q = P([188 * Math.sin(a), -188 * Math.cos(a)]); vctx.fillText(S.SEG[i], q[0], q[1] + 5); }
    vctx.restore();
  }
  function dot(p, r, fill, txt) {
    vctx.beginPath(); vctx.arc(p[0], p[1], r, 0, 2 * Math.PI); vctx.fillStyle = fill; vctx.fill();
    vctx.lineWidth = 2; vctx.strokeStyle = '#000'; vctx.stroke();
    if (txt) { vctx.fillStyle = '#fff'; vctx.font = '700 13px system-ui'; vctx.textAlign = 'center'; vctx.fillText(txt, p[0], p[1] - r - 6); }
  }
  function frame() {
    C.raf = 0;
    if (!C.open || !C.video) return;
    fitView();
    const t = viewXf(), src = C.mode === 'tap' && C.tapItem ? C.tapItem.frame : C.video;
    vctx.fillStyle = '#000'; vctx.fillRect(0, 0, view.width, view.height);
    try { vctx.drawImage(src, t.v.x, t.v.y, t.v.w, t.v.h, t.ox, t.oy, t.v.w * t.k, t.v.h * t.k); } catch (e) { }
    if (C.mode === 'calibrate') {
      drawBoard(t, 0.85);
      C.cal.forEach((p, i) => dot(toCanvas(t, p), 9, C.drag && C.drag.i === i ? '#ff5a4f' : '#50dcff', CAL_NAMES[i]));
      if (C.drag) loupe(C.cal[C.drag.i]);
    } else if (C.mode === 'watch') {
      drawBoard(t, 0.35);
      (C.turn ? C.turn.shots : []).forEach((s, k) => dot(toCanvas(t, [s.img.x, s.img.y]), 7, s.flagged ? '#f0b429' : '#3fb27f', s.final.label));
    } else if (C.mode === 'tap' && C.straight && C.tapItem && C.tapItem.rect) {
      const r = rectXf();
      vctx.fillStyle = '#000'; vctx.fillRect(0, 0, view.width, view.height);
      vctx.drawImage(r.r.cv, r.ox, r.oy, r.r.S * r.k, r.r.S * r.k);
      vctx.save(); vctx.beginPath(); vctx.rect(r.ox, r.oy, r.r.S * r.k, r.r.S * r.k); vctx.clip();
      drawBoard(r, 0.3);
      (C.turn ? C.turn.shots : []).forEach(s => { if (s.board) dot(r.board([s.board.x, s.board.y]), 6, '#3fb27f', s.final.label); });
      vctx.restore();
    } else if (C.mode === 'tap') {
      drawBoard(t, 0.25);
    }
    C.raf = requestAnimationFrame(frame);
  }
  function loupe(p) { // 4x zoom of the area under the dragged handle, top-left corner
    const s = Math.round(view.width * 0.34), z = 4, src = s / z / (view.width / C.vw);
    const sx = p[0] - src / 2, sy = p[1] - src / 2;
    vctx.save(); vctx.fillStyle = '#000'; vctx.fillRect(8, 8, s, s);
    vctx.beginPath(); vctx.rect(8, 8, s, s); vctx.clip();
    try { drawClipped(vctx, C.video, C.vw, C.vh, sx, sy, src, src, 8, 8, s, s); } catch (e) { }
    // overlay wires in the loupe too
    const t = { v: { x: sx, y: sy }, k: s / src, ox: 8, oy: 8 };
    drawBoard(t, 0.9);
    vctx.strokeStyle = '#ff5a4f'; vctx.lineWidth = 1.5;
    vctx.beginPath(); vctx.moveTo(8 + s / 2, 8); vctx.lineTo(8 + s / 2, 8 + s); vctx.moveTo(8, 8 + s / 2); vctx.lineTo(8 + s, 8 + s / 2); vctx.stroke();
    vctx.restore(); vctx.strokeStyle = '#fff'; vctx.strokeRect(8, 8, s, s);
  }
  /* ---------------- straightened tap view ---------------- */
  function buildRect(it) {
    if (!it.src) it.src = it.frame.getContext('2d').getImageData(0, 0, C.vw, C.vh);
    const S = 640, R = C.zoomOut ? 215 : it.zr, c = C.zoomOut ? [0, 0] : it.zc;
    const cv = document.createElement('canvas'); cv.width = cv.height = S;
    cv.getContext('2d').putImageData(new ImageData(V.rectify(it.src, C.cm.Hi, c[0], c[1], R, S), S, S), 0, 0);
    it.rect = { cv, cx: c[0], cy: c[1], R, S };
  }
  function rectXf() { // board mm <-> canvas px for the straightened view
    const r = C.tapItem.rect, k = Math.min(view.width, view.height) / r.S;
    const ox = (view.width - r.S * k) / 2, oy = (view.height - r.S * k) / 2, sc = r.S * k / (2 * r.R);
    return { r, k, ox, oy, board: p => [ox + (p[0] - r.cx + r.R) * sc, oy + (p[1] - r.cy + r.R) * sc],
      fromCanvas: q => [(q[0] - ox) / sc + r.cx - r.R, (q[1] - oy) / sc + r.cy - r.R] };
  }
  function kick() { if (C.open && !C.raf) C.raf = requestAnimationFrame(frame); }

  /* ---------------- calibration ---------------- */
  function setCal(cal) {
    C.cal = cal.map(p => [p[0], p[1]]);
    C.cm = V.calModel(C.cal); C.crop = V.boardCrop(C.cm);
  }
  function saveCal() { try { localStorage.setItem('darts-cal', JSON.stringify({ vw: C.vw, vh: C.vh, cal: C.cal })); } catch (e) { } }
  function loadCal() {
    try { const c = JSON.parse(localStorage.getItem('darts-cal') || 'null'); if (c && c.vw === C.vw && c.vh === C.vh && c.cal.length === 4) return c.cal; } catch (e) { }
    return null;
  }
  async function calDone() {
    C.tracker = V.createTracker(); C.turn = newTurn();
    C.empty = C.stable = C.prev = grabRoi();
    C.lastAfter = await cropBlob(C.video); C.beforeFrame = snapshot();
    captureDriftRef(); C.drift = null; saveCal();
    C.session.cals.push({ t: Date.now(), cal: C.cal.map(p => p.map(r1)), crop: Object.assign({}, C.crop) });
    saveSessionMeta();
    setMode('watch'); say('Calibrated. Throw when ready.');
  }
  // number ring template (board mm), drawn once: white numbers on black, upright, 20 at the top
  // two styles: numbers printed upright, and numbers turned to face the centre (some boards)
  const numImgs = [];
  function numTemplate(radial) {
    const n = 460, cv = document.createElement('canvas'); cv.width = cv.height = n; const g = cv.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, n, n); g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 24px Arial, Helvetica, sans-serif';
    for (let i = 0; i < 20; i++) {
      const a = i * 18 * Math.PI / 180;
      g.save(); g.translate(n / 2 + 196 * Math.sin(a), n / 2 - 196 * Math.cos(a)); if (radial) g.rotate(a);
      g.strokeText(String(S.SEG[i]), 0, 0); g.fillText(String(S.SEG[i]), 0, 0); g.restore();
    }
    const d = g.getImageData(0, 0, n, n).data;
    return (x, y) => { const xi = (x + 230) | 0, yi = (y + 230) | 0; return xi < 0 || yi < 0 || xi >= n || yi >= n ? 0 : d[(yi * n + xi) * 4] / 255; };
  }
  function numT() { if (!numImgs.length) numImgs.push(numTemplate(false), numTemplate(true)); return numImgs; }
  async function findBoardNow() {
    if (!C.video || C.mode !== 'calibrate' || C.finding) return;
    C.finding = true; C.found = null; renderCtl();
    await new Promise(r => setTimeout(r, 30));
    try {
      const r = V.findBoard(snapshot().getContext('2d').getImageData(0, 0, C.vw, C.vh), numT());
      C.found = r;
      if (r.ok && r.cal) setCal(r.cal);
      C.session && C.session.events.push({ t: Date.now(), type: 'find-board', ok: r.ok, fit: r.fit && Math.round(r.fit * 1000) / 1000, numConf: r.numConf && Math.round(r.numConf * 1000) / 1000 });
    } catch (e) { C.found = { ok: false, why: e.message }; }
    C.finding = false; renderCtl(); kick();
  }
  async function autoCal() {
    if (!C.model) return;
    for (let pass = 0; pass < 2; pass++) {
      const r = await detect(C.video);
      const pc = V.pickCal(r.dets.map(d => Object.assign({}, d, { x: d.ix, y: d.iy })));
      const ok = pc.pts.filter(Boolean).length;
      const filled = S.fillMissingCal(pc.pts);
      if (!filled) { say(`The model found ${ok} of 4 points. Drag them by hand.`); return; }
      setCal(filled);
    }
    say('Points placed by the model. Check the rings, then tap Done.'); renderCtl();
  }

  /* ---------------- drift ---------------- */
  const DP = { pw: 24, r: 10 }; // half-resolution patch and search radius
  function region(p) {
    const R = DP.pw + 2 * DP.r; smallCv.width = smallCv.height = R;
    smallCtx.fillStyle = '#000'; smallCtx.fillRect(0, 0, R, R);
    drawClipped(smallCtx, C.video, C.vw, C.vh, p[0] - R, p[1] - R, 2 * R, 2 * R, 0, 0, R, R);
    return gray(smallCtx, R, R);
  }
  function driftPoints() { const out = []; for (let i = 0; i < 8; i++) { const a = (i * 45 + 22.5) * Math.PI / 180; out.push(C.cm.toImage([200 * Math.sin(a), -200 * Math.cos(a)])); } return out; }
  function captureDriftRef() {
    const R = DP.pw + 2 * DP.r;
    C.driftRef = driftPoints().map(p => {
      const g = region(p), patch = new Uint8Array(DP.pw * DP.pw);
      for (let y = 0; y < DP.pw; y++) for (let x = 0; x < DP.pw; x++) patch[y * DP.pw + x] = g[(y + DP.r) * R + x + DP.r];
      return { p, patch };
    });
  }
  function checkDrift() {
    C.lastDriftT = performance.now();
    if (!C.driftRef) return;
    const R = DP.pw + 2 * DP.r, dx = [], dy = [];
    C.driftRef.forEach(ref => {
      const s = V.patchShift(ref.patch, DP.pw, DP.pw, DP.r, DP.r, region(ref.p), R, R, DP.r);
      if (s.cost / (DP.pw * DP.pw) < 18) { dx.push(s.dx * 2); dy.push(s.dy * 2); }
    });
    if (dx.length < 4) return;
    const m = [V.median(dx), V.median(dy)], d = Math.hypot(m[0], m[1]);
    const was = !!C.drift;
    if (d >= CFG.driftPx) C.drift = { dx: m[0], dy: m[1], px: d };
    else if (d < 2) C.drift = null;
    if (was !== !!C.drift) { renderCtl(); if (C.drift) say('The board looks moved. Re-align before the next dart.'); }
  }
  function realign() {
    if (!C.drift) return;
    const { dx, dy } = C.drift;
    setCal(C.cal.map(p => [p[0] + dx, p[1] + dy]));
    // the tracking area follows the calibration, so the old empty baseline still lines up with the board
    C.stable = C.prev = grabRoi(); C.beforeFrame = snapshot();
    if (!C.tracker || C.tracker.darts === 0) C.empty = C.stable;
    captureDriftRef(); C.drift = null; saveCal();
    C.session.cals.push({ t: Date.now(), cal: C.cal.map(p => p.map(r1)), realign: [dx, dy] }); saveSessionMeta();
    say('Re-aligned.'); renderCtl();
  }

  /* ---------------- model ---------------- */
  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); }); }
  async function initModel(buf, name) {
    if (!window.ort) await loadScript(CFG.ort + 'ort.webgpu.min.js');
    ort.env.wasm.wasmPaths = CFG.ort;
    let sess = null, ep = null, lastErr = null;
    for (const p of (navigator.gpu ? ['webgpu', 'wasm'] : ['wasm'])) {
      try { sess = await ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: [p] }); ep = p; break; } catch (e) { lastErr = e; }
    }
    if (!sess) throw lastErr || new Error('No backend');
    C.model = sess; C.modelName = name; C.ep = ep; C.modelErr = null;
    const meta = sess.inputMetadata && sess.inputMetadata[0];
    if (meta && meta.shape && typeof meta.shape[2] === 'number') CFG.inSize = meta.shape[2];
  }
  async function pickModel(file) {
    try {
      say('Loading model…');
      const buf = await file.arrayBuffer();
      await initModel(buf, file.name);
      await kvSet('model', { name: file.name, buf });
      say(`Model ${file.name} ready (${C.ep}).`);
    } catch (e) { C.modelErr = e.message; say('Model failed to load: ' + e.message); }
    renderCtl();
  }
  async function detect(src) {
    const n = CFG.inSize, cr = C.crop;
    detCv.width = detCv.height = n; detCtx.fillStyle = '#000'; detCtx.fillRect(0, 0, n, n);
    drawClipped(detCtx, src, C.vw, C.vh, cr.x, cr.y, cr.side, cr.side, 0, 0, n, n);
    const px = detCtx.getImageData(0, 0, n, n).data, nn = n * n, f = new Float32Array(3 * nn);
    for (let i = 0; i < nn; i++) { f[i] = px[4 * i] / 255; f[nn + i] = px[4 * i + 1] / 255; f[2 * nn + i] = px[4 * i + 2] / 255; }
    const t0 = performance.now();
    const out = await C.model.run({ [C.model.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, n, n]) });
    const o = out[C.model.outputNames[0]], rows = o.dims[1], N = o.dims[2];
    const dets = V.decodeYolo(o.data, N, rows - 4, n).map(d => Object.assign(d, { ix: cr.x + d.x * cr.side, iy: cr.y + d.y * cr.side }));
    return { dets, ms: Math.round(performance.now() - t0) };
  }

  /* ---------------- storage ---------------- */
  let dbp = null;
  function db() {
    return dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('darts-cam', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('shots', { keyPath: ['session', 'n'] }).createIndex('session', 'session'); d.createObjectStore('kv'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => { const t = d.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => res(q ? q.result : undefined); t.onerror = () => rej(t.error); });
  }
  const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put(v, k)).catch(e => console.warn(e));
  const kvGet = k => tx('kv', 'readonly', s => s.get(k)).catch(() => null);
  const putShot = s => tx('shots', 'readwrite', st => st.put(s)).catch(e => console.warn('save failed', e));
  const getShot = key => tx('shots', 'readonly', s => s.get(key));
  function saveSessionMeta() { kvSet('session:' + C.session.id, C.session); kvSet('lastSession', C.session.id); }
  function newSession() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    C.session = {
      id: `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`,
      started: d.toISOString(), app: VERSION, ua: navigator.userAgent, video: [C.vw, C.vh], cfg: CFG,
      cals: [], events: [], model: C.modelName,
    };
    C.shotN = 0; saveSessionMeta(); // C.index keeps links to earlier sessions, so fixes after a reload still reach their records
  }

  /* ---------------- tracking loop ---------------- */
  function tick() {
    if (!C.tracker || !C.video || (C.mode !== 'watch' && C.mode !== 'tap')) return;
    const cur = grabRoi();
    const gain = ref => { const m = V.mean(ref); return m > 0 ? V.mean(cur) / m : 1; };
    const motion = V.changedFrac(cur, C.prev, CFG.thr, gain(C.prev));
    const gS = gain(C.stable), vsStable = V.changedFrac(cur, C.stable, CFG.thr, gS), vsEmpty = V.changedFrac(cur, C.empty, CFG.thr, gain(C.empty));
    C.prev = cur; C.diag = { motion, vsStable, vsEmpty, state: C.tracker.state };
    for (const e of C.tracker.step({ t: performance.now(), motion, vsStable, vsEmpty })) {
      if (e === 'dart') {
        const box = V.changeBox(cur, C.stable, CFG.roi, CFG.roi, CFG.thr, gS);
        C.stable = cur; const diag = Object.assign({}, C.diag);
        const item = { frame: snapshot(), box: roiBoxToVideo(box), diag, t: Date.now(), beforeFrame: C.beforeFrame };
        C.beforeFrame = item.frame;
        C.chain = C.chain.then(() => onDart(item)).catch(err => console.error(err));
      } else if (e === 'rebase') { // something changed for good (light, an object): take it as the new normal
        C.stable = cur; if (C.tracker.darts === 0) C.empty = cur; C.beforeFrame = snapshot();
        C.session && C.session.events.push({ t: Date.now(), type: 'rebase', darts: C.tracker.darts, diag: Object.assign({}, C.diag) });
      } else if (e === 'cleared') {
        C.stable = cur; C.empty = cur; C.beforeFrame = snapshot();
        C.chain = C.chain.then(() => onCleared()).catch(err => console.error(err));
      }
    }
    if (C.tracker.state === 'watch' && performance.now() - C.lastDriftT > CFG.driftEveryMs) checkDrift();
    status();
  }
  function roiBoxToVideo(b) {
    if (!b) return null;
    const k = C.crop.side / CFG.roi;
    return { x: C.crop.x + b.x0 * k, y: C.crop.y + b.y0 * k, w: (b.x1 - b.x0 + 1) * k, h: (b.y1 - b.y0 + 1) * k };
  }

  async function onDart(item) {
    item.before = C.lastAfter;
    item.after = await cropBlob(item.frame);
    C.lastAfter = item.after;
    if (C.model) {
      try {
        const r = await detect(item.frame); item.det = r;
        checkModelCal(r.dets);
        const cands = r.dets.filter(d => d.cls === 'dart').map(d => ({ p: C.cm.toBoard([d.ix, d.iy]), conf: d.conf, img: [d.ix, d.iy] }));
        const nd = V.newDart(cands, C.turn.darts);
        if (nd) { submitShot(item, nd.img, 'model', nd.conf); return; }
      } catch (e) { C.modelErr = e.message; console.warn(e); }
    }
    if (!C.model && item.beforeFrame) { // built-in scorer: find the new dart's tip from the before/after frames
      try {
        const t0 = performance.now();
        const px = cv => cv.getContext('2d').getImageData(0, 0, C.vw, C.vh);
        const r = V.findTip(px(item.beforeFrame), px(item.frame), C.cm, C.crop);
        if (r && r.conf >= CFG.autoMinConf) {
          item.det = { dets: [{ cls: 'dart', conf: r.conf, ix: r.p[0], iy: r.p[1] }], ms: Math.round(performance.now() - t0) };
          submitShot(item, r.p, 'auto', r.conf); return;
        }
      } catch (e) { console.warn(e); }
    }
    C.pending.push(item);
    if (C.mode !== 'tap') nextTap();
  }
  function checkModelCal(dets) {
    const pc = V.pickCal(dets.map(d => Object.assign({}, d, { x: d.ix, y: d.iy })));
    const ds = [], off = [0, 0];
    pc.pts.forEach((p, i) => { if (p && pc.conf[i] > 0.5) { ds.push(Math.hypot(p[0] - C.cal[i][0], p[1] - C.cal[i][1])); off[0] += p[0] - C.cal[i][0]; off[1] += p[1] - C.cal[i][1]; } });
    if (ds.length >= 3 && V.median(ds) > C.crop.side * 0.012 && !C.drift) {
      C.drift = { dx: off[0] / ds.length, dy: off[1] / ds.length, px: V.median(ds), byModel: true };
      renderCtl();
    }
  }
  function nextTap() {
    C.tapItem = C.pending.shift() || null; C.zoomOut = false;
    if (C.tapItem) {
      const b = C.tapItem.box, cr = C.crop;
      let s = b ? Math.max(b.w, b.h) * 1.6 : cr.side * 0.5;
      s = Math.min(cr.side, Math.max(cr.side * 0.3, s));
      const cx = b ? b.x + b.w / 2 : cr.x + cr.side / 2, cy = b ? b.y + b.h / 2 : cr.y + cr.side / 2;
      C.tapItem.zoom = { x: cx - s / 2, y: cy - s / 2, w: s, h: s };
      // the same area in board mm for the straightened view
      const zc = C.cm.toBoard([cx, cy]);
      let ext = 0;
      if (b) [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].forEach(q => { const m = C.cm.toBoard(q); ext = Math.max(ext, Math.abs(m[0] - zc[0]), Math.abs(m[1] - zc[1])); });
      const far = Math.hypot(zc[0], zc[1]) > 230;
      C.tapItem.zc = b && !far ? zc : [0, 0];
      C.tapItem.zr = b && !far ? Math.min(110, Math.max(45, ext * 1.3)) : 215;
      try { buildRect(C.tapItem); } catch (e) { C.tapItem.rect = null; }
      setMode('tap');
      if (!C.open) { openPanel(); }
    } else {
      setMode('watch');
      if (C.clearPending) { C.clearPending = false; finishTurn(); }
    }
  }
  function submitShot(item, imgPt, source, conf) {
    const mm = C.cm.toBoard(imgPt), s = S.locate(mm[0], mm[1]);
    const miss = source === 'tap-miss';
    const d = miss ? { num: 0, mult: 0 } : { num: s.num, mult: s.mult, x: r1(mm[0]), y: r1(mm[1]) };
    const flagged = (source === 'model' || source === 'auto') && (s.margin < CFG.flagMm || conf < CFG.flagConf);
    const alts = flagged ? V.alternatives(mm[0], mm[1], 3).slice(0, 4) : null;
    const g = game(), st = g ? g.state() : null;
    if (st && st.screen === 'game' && C.turn.turnsAt === null) C.turn.turnsAt = st.turns;
    const idx = g ? g.submit(g === window.DartsTest ? Object.assign({ flagged }, d) : d) : -1;
    if (!miss) C.turn.darts.push(mm);
    const lab = { num: d.num, mult: d.mult, label: S.label(d) };
    const cr = C.crop;
    const shot = {
      session: C.session.id, n: ++C.shotN, t: item.t, turn: C.turn.id, source,
      gameId: st ? st.gameId : null, logIdx: idx, player: st ? st.name : null, test: st && st.test ? st.test : null,
      img: miss ? null : { x: r1(imgPt[0]), y: r1(imgPt[1]) },
      board: miss ? null : { x: r1(mm[0]), y: r1(mm[1]) },
      pred: Object.assign({}, lab, { margin: miss ? null : r1(s.margin), conf: conf == null ? null : Math.round(conf * 1000) / 1000 }),
      final: lab, flagged, corrected: false, removed: false,
      cal: C.cal.map(p => p.map(r1)), crop: { x: r1(cr.x), y: r1(cr.y), side: r1(cr.side), out: cropOut() },
      dets: item.det ? item.det.dets.map(x => ({ cls: x.cls, conf: Math.round(x.conf * 1000) / 1000, x: r1(x.ix), y: r1(x.iy) })) : null,
      detMs: item.det ? item.det.ms : null, latencyMs: Date.now() - item.t,
      diag: item.diag, changeBox: item.box, before: item.before || null, after: item.after || null,
    };
    if (idx >= 0) { C.index.set(`${shot.gameId}:${idx}`, [shot.session, shot.n]); saveIndex(); }
    C.turn.shots.push(shot); putShot(shot);
    C.last = { shot, alts };
    if (flagged) say(`Check: ${lab.label}?`);
    renderCtl(); kick();
  }
  async function onCleared() {
    if (C.mode === 'tap' || C.pending.length) { C.clearPending = true; return; }
    finishTurn();
  }
  function finishTurn() {
    const g = game(), st = g ? g.state() : null;
    let filled = 0;
    if (st && st.screen === 'game' && st.winner === null && C.turn.turnsAt !== null && st.turns === C.turn.turnsAt) {
      if (!st.noFill) for (let k = st.turnLen; k < 3; k++) { g.submit({ num: 0, mult: 0 }); filled++; }
      g.next();
    }
    // keep every flagged, corrected or tapped dart; about one in five of the confident rest
    C.turn.shots.forEach(s => {
      if (!s.flagged && !s.corrected && !s.test && s.source === 'model' && s.n % CFG.keepEvery !== 0) { s.before = null; s.after = null; s.pruned = true; putShot(s); }
    });
    C.session.events.push({ t: Date.now(), type: 'turn-end', turn: C.turn.id, filledMisses: filled });
    saveSessionMeta();
    C.turn = newTurn(); C.last = null;
    say(filled ? `Darts out. ${filled} counted as ${filled === 1 ? 'a miss' : 'misses'}.` : 'Darts out. Next player.');
    renderCtl();
  }

  // corrections made in the game (Fix, Undo, Remove) or with the one-tap alternatives
  function onGame(type, idx, d) {
    const st = game() && game().state();
    C.session && C.session.events.push({ t: Date.now(), type, idx, d: d || null, gameId: st ? st.gameId : null });
    const key = st && C.index.get(`${st.gameId}:${idx}`);
    if (!key) return;
    if (type === 'remove' || type === 'undo') { C.index.delete(`${st.gameId}:${idx}`); saveIndex(); }
    getShot(key).then(s => {
      if (!s) return;
      if (type === 'fix') {
        s.final = { num: d.num, mult: d.mult, label: S.label(d) };
        s.corrected = (d.num !== s.pred.num || d.mult !== s.pred.mult);
        if (d.x !== undefined && C.cm) { const p = C.cm.toImage([d.x, d.y]); s.fixImg = { x: r1(p[0]), y: r1(p[1]) }; s.fixBoard = { x: d.x, y: d.y }; }
        else { s.fixImg = null; s.fixBoard = null; } // a number-pad fix knows the segment, not the spot
      } else if (type === 'confirm') { s.confirmed = true; }
      else if (type === 'remove' || type === 'undo') {
        s.removed = true;
        // not a real dart (or taken back): the camera stops counting it, so the next real dart is not blocked
        if (C.turn && s.turn === C.turn.id && s.board && C.tracker) {
          C.tracker.darts = Math.max(0, C.tracker.darts - 1);
          const k = C.turn.darts.findIndex(m => Math.abs(m[0] - s.board.x) < 0.2 && Math.abs(m[1] - s.board.y) < 0.2);
          if (k >= 0) C.turn.darts.splice(k, 1);
        }
      }
      putShot(s);
      const live = C.turn && C.turn.shots.find(x => x.n === s.n); if (live) Object.assign(live, s);
      renderCtl();
    }).catch(e => console.warn(e));
    if (C.session) saveSessionMeta(); // after a reload the camera may not be started yet
  }

  /* ---------------- export ---------------- */
  function yoloFor(s, all) {
    // labels for the "after" crop: four calibration points plus every dart on the board in that turn
    const cr = s.crop, nx = p => ((p[0] - cr.x) / cr.side), ny = p => ((p[1] - cr.y) / cr.side);
    const lines = s.cal.map((p, i) => `${i + 1} ${nx(p).toFixed(6)} ${ny(p).toFixed(6)} 0.0250 0.0250`);
    let exact = true;
    all.filter(o => o.turn === s.turn && o.n <= s.n && !o.removed && o.final.num !== 0).forEach(o => {
      let p = null;
      if (o.fixImg) p = [o.fixImg.x, o.fixImg.y];
      else if (!o.corrected && o.img) p = [o.img.x, o.img.y];
      if (!p) { exact = false; return; }
      lines.push(`0 ${nx(p).toFixed(6)} ${ny(p).toFixed(6)} 0.0250 0.0250`);
    });
    return { text: lines.join('\n') + '\n', exact };
  }
  async function exportSession(testReport) {
    if (!C.session) return;
    say('Building the export…');
    const shots = await tx('shots', 'readonly', s => s.index('session').getAll(C.session.id));
    const files = [], meta = [];
    for (const s of shots) {
      const id = String(s.n).padStart(4, '0'), m = Object.assign({}, s);
      delete m.before; delete m.after;
      if (s.before) { files.push({ name: `shots/${id}_before.jpg`, data: new Uint8Array(await s.before.arrayBuffer()) }); m.beforeFile = `shots/${id}_before.jpg`; }
      if (s.after) {
        files.push({ name: `shots/${id}_after.jpg`, data: new Uint8Array(await s.after.arrayBuffer()) }); m.afterFile = `shots/${id}_after.jpg`;
        const y = yoloFor(s, shots); files.push({ name: `labels/${id}_after.txt`, data: y.text }); m.labelExact = y.exact;
      }
      meta.push(m);
    }
    const summary = {
      darts: shots.length, corrected: shots.filter(s => s.corrected).length, flagged: shots.filter(s => s.flagged).length,
      tapped: shots.filter(s => s.source === 'tap').length, removed: shots.filter(s => s.removed).length,
    };
    const test = testReport && testReport.id ? testReport : (window.DartsTest && window.DartsTest.report ? window.DartsTest.report() : null);
    files.unshift({ name: 'session.json', data: JSON.stringify({ session: C.session, summary, testReport: test, shots: meta }, null, 1) });
    files.unshift({ name: 'README.txt', data: `Darts camera session ${C.session.id} (${VERSION}).\nshots/NNNN_after.jpg is the board crop after the dart landed, NNNN_before.jpg before it.\nlabels/ are YOLO labels for the after crops: classes dart=0, cal1..cal4=1..4, same as training.\nCalibration points come from the on-screen calibration, darts from taps, the model, or Fix taps on the board.\nsession.json holds every dart: prediction, final score after corrections, calibration, detections, timings.\nDo not commit this file to git.\n` });
    const zip = Z.makeZip(files), name = `darts-session-${C.session.id}.zip`;
    const blob = new Blob([zip], { type: 'application/zip' });
    const file = typeof File !== 'undefined' ? new File([blob], name, { type: 'application/zip' }) : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file] }) && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    say(`Exported ${shots.length} darts.`);
  }

  /* ---------------- camera start/stop ---------------- */
  async function startCamera() {
    try {
      let stream;
      if (window.DartsSim && window.DartsSim.enabled) stream = window.DartsSim.stream();
      else {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser has no camera access here. Open the app over HTTPS.');
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      }
      C.stream = stream;
      const v = C.video || document.createElement('video');
      v.setAttribute('playsinline', ''); v.muted = true; v.srcObject = stream; C.video = v;
      if (!v.isConnected) { v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none'; document.body.appendChild(v); }
      await v.play();
      await new Promise(r => { const ok = () => v.videoWidth > 0 ? r() : requestAnimationFrame(ok); ok(); });
      C.vw = v.videoWidth; C.vh = v.videoHeight; roiMask = null;
      try { C.wake = await navigator.wakeLock?.request('screen'); } catch (e) { }
      newSession();
      setCal(loadCal() || V.defaultCal(C.vw, C.vh));
      clearInterval(C.timer); C.timer = setInterval(tick, CFG.tick);
      setMode('calibrate');
      setTimeout(findBoardNow, 900); // let exposure settle
      if (!C.model) { const m = await kvGet('model'); if (m && m.buf) initModel(m.buf, m.name).then(renderCtl).catch(e => { C.modelErr = e.message; renderCtl(); }); }
    } catch (e) {
      say(e.name === 'NotAllowedError' ? 'Camera permission was refused. Allow it in the browser settings.' : 'Camera failed: ' + e.message);
      renderCtl();
    }
  }
  function stopCamera() {
    clearInterval(C.timer); C.timer = null;
    if (C.stream) C.stream.getTracks().forEach(t => t.stop());
    C.stream = null; C.tracker = null; C.pending = []; C.tapItem = null;
    try { C.wake && C.wake.release(); } catch (e) { }
    setMode('off');
  }
  // re-take the wake lock when the page comes back
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && C.stream) { try { C.wake = await navigator.wakeLock?.request('screen'); } catch (e) { } }
  });

  /* ---------------- panel, controls ---------------- */
  function setMode(m) { C.mode = m; renderCtl(); status(); kick(); }
  function openPanel() { C.open = true; root.classList.add('on'); pill.classList.remove('on'); renderCtl(); kick(); }
  function hidePanel() { C.open = false; root.classList.remove('on'); status(); }
  function status() {
    const g = game() && game().state();
    let s = '';
    if (C.mode === 'off') s = 'Camera off';
    else if (C.mode === 'calibrate') s = 'Calibrating';
    else if (C.mode === 'tap') s = 'Tap the dart';
    else if (C.tracker) s = { watch: 'Watching', moving: 'Movement…', settling: 'Settling…' }[C.tracker.state] + ` · ${C.tracker.darts}/3 on board`;
    stEl.textContent = s;
    const show = !C.open && C.mode !== 'off';
    pill.classList.toggle('on', show);
    pill.classList.toggle('warn', !!C.drift || C.mode === 'calibrate' || !!(C.last && C.last.alts));
    pill.querySelector('span').textContent = 'Camera · ' + (C.drift ? 'board moved' : s);
    const dg = ctl.querySelector('.diag');
    if (dg && C.diag) dg.textContent = `motion ${(C.diag.motion * 100).toFixed(2)}%  vs stable ${(C.diag.vsStable * 100).toFixed(2)}%  vs empty ${(C.diag.vsEmpty * 100).toFixed(2)}%  ${C.diag.state}` + (g ? `  · game ${g.screen}` : '');
  }
  function modelLine() {
    if (C.model) return `Model <b>${esc(C.modelName)}</b> on ${C.ep}. Darts score themselves; near-wire darts ask for one tap.`;
    if (C.modelErr) return `Model error: ${esc(C.modelErr)}. The built-in scorer is on.`;
    return 'Built-in scorer: darts score themselves. Near-wire darts ask you to pick; if a dart can\'t be found you tap it.';
  }
  function renderCtl() {
    let h = '';
    if (C.drift) h += `<div class="drift"><p><b>The board or phone moved</b> by about ${Math.round(C.drift.px)} px${C.drift.byModel ? ' (seen by the model)' : ''}.</p><div class="row"><button class="btn primary" data-c="realign">Re-align</button><button class="btn" data-c="recal">Recalibrate</button><button class="btn ghost" data-c="nodrift">Ignore</button></div></div>`;
    if (C.mode === 'off') {
      h += `<p><b>Set up the phone</b></p><ul><li>Tripod at bullseye height, 0.6 to 1.0 m from the board.</li><li>25 to 35 degrees to the side of straight-on, portrait, 1x lens.</li><li>Whole board and number ring in view, good even light.</li></ul>
        <div class="row"><button class="btn primary" data-c="start">Start camera</button></div>`;
    } else if (C.mode === 'calibrate') {
      const f = C.found;
      if (C.finding) h += `<p><b>Finding your board…</b></p>`;
      else if (f && f.ok) h += `<p><b>Board found.</b> The blue lines should sit on your board's wires, with the blue 20 on your 20. Pull your darts out and tap Start.</p>`;
      else if (f) h += `<p><b>Couldn't find the board</b> (${esc(f.why)}). Get the whole board in view with even light, then tap Find board. Or drag the 4 dots onto the outer double wire at 5|20, 17|3, 8|11 and 13|6.</p>`;
      else h += `<p><b>Point the camera at the board.</b></p>`;
      h += `<div class="row"><button class="btn primary" data-c="done" ${C.finding ? 'disabled' : ''}>Start scoring</button><button class="btn" data-c="find" ${C.finding ? 'disabled' : ''}>Find board</button></div>
        <details style="margin-top:8px"><summary style="color:var(--mute,#93a0b2)">Adjust by hand</summary><p>Drag a dot to move it. Rotate turns all four a quarter turn.</p><div class="row">${C.model ? '<button class="btn" data-c="auto">Model place</button>' : ''}<button class="btn" data-c="rot">Rotate dots</button><button class="btn" data-c="reset">Reset dots</button></div></details>`;
    } else if (C.mode === 'tap') {
      const left = C.pending.length;
      h += `<p><b>Tap the tip of the new dart</b>, where it enters the board.${left ? ` ${left} more waiting.` : ''}</p>
        <div class="row"><button class="btn" data-c="tapmiss">Missed the board</button><button class="btn" data-c="tapnone">Not a dart</button><button class="btn ghost" data-c="zoom">${C.zoomOut ? 'Zoom in' : 'Zoom out'}</button><button class="btn ghost" data-c="straight">${C.straight ? 'Camera view' : 'Straight view'}</button></div>`;
    } else {
      const last = C.last;
      if (last && last.alts && last.alts.length > 1 && !last.shot.removed) {
        h += `<div class="flag"><p><b>Check this dart.</b> It is close to a wire. Tap the right one.</p><div class="row">${last.alts.map(a => `<button class="btn ${a.label === last.shot.final.label ? 'primary' : ''}" data-c="alt" data-n="${a.num}" data-m="${a.mult}">${esc(a.label)}</button>`).join('')}</div></div>`;
      } else if (last) h += `<p>Last dart: <span class="big">${esc(last.shot.final.label)}</span>${last.shot.corrected ? ' (fixed)' : ''}</p>`;
      h += `<p>${modelLine()}</p>
        <div class="row"><button class="btn" data-c="out">Darts are out</button><button class="btn" data-c="recal">Recalibrate</button><button class="btn" data-c="model">${C.model ? 'Change model' : 'Load model'}</button></div>
        <div class="row"><button class="btn" data-c="export">Export session (${C.shotN} darts)</button><button class="btn ghost" data-c="stop">Stop camera</button></div>
        <div class="diag"></div>`;
    }
    ctl.innerHTML = h; status();
  }
  const modelInput = document.createElement('input'); modelInput.type = 'file'; modelInput.accept = '.onnx'; modelInput.hidden = true; document.body.appendChild(modelInput);
  modelInput.addEventListener('change', () => { if (modelInput.files[0]) pickModel(modelInput.files[0]); modelInput.value = ''; });

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    const c = b.dataset.c;
    if (c === 'hide') hidePanel();
    else if (c === 'start') startCamera();
    else if (c === 'stop') stopCamera();
    else if (c === 'done') calDone();
    else if (c === 'auto') autoCal();
    else if (c === 'reset') { setCal(V.defaultCal(C.vw, C.vh)); kick(); }
    else if (c === 'recal') { C.drift = null; C.found = null; setMode('calibrate'); setTimeout(findBoardNow, 300); }
    else if (c === 'realign') realign();
    else if (c === 'nodrift') { C.drift = null; captureDriftRef(); renderCtl(); }
    else if (c === 'model') modelInput.click();
    else if (c === 'export') exportSession();
    else if (c === 'out') { if (C.tracker) C.tracker.reset(0); C.stable = C.empty = C.prev = grabRoi(); C.beforeFrame = snapshot(); C.chain = C.chain.then(() => onCleared()); }
    else if (c === 'zoom') { C.zoomOut = !C.zoomOut; if (C.tapItem && C.straight) { try { buildRect(C.tapItem); } catch (e) { } } renderCtl(); kick(); }
    else if (c === 'straight') { C.straight = !C.straight; try { localStorage.setItem('darts-straight', C.straight ? '1' : '0'); } catch (e) { } if (C.tapItem && C.straight && !C.tapItem.rect) { try { buildRect(C.tapItem); } catch (e) { } } renderCtl(); kick(); }
    else if (c === 'find') findBoardNow();
    else if (c === 'rot') { setCal(V.rotateCal(C.cal)); kick(); }
    else if (c === 'tapmiss') { const it = C.tapItem; submitShot(it, [0, 0], 'tap-miss', null); nextTap(); }
    else if (c === 'tapnone') { if (C.tracker) C.tracker.darts = Math.max(0, C.tracker.darts - 1); C.session.events.push({ t: Date.now(), type: 'not-a-dart' }); nextTap(); }
    else if (c === 'alt') {
      const s = C.last && C.last.shot; if (!s) return;
      const d = { num: +b.dataset.n, mult: +b.dataset.m };
      if (s.logIdx >= 0 && game()) game().replace(s.logIdx, d); // segment only: the true tip position is not known
      else { s.final = { num: d.num, mult: d.mult, label: S.label(d) }; s.corrected = d.num !== s.pred.num || d.mult !== s.pred.mult; putShot(s); }
      C.last.alts = null; renderCtl();
    }
  });
  pill.addEventListener('click', openPanel);

  // calibration dragging and tap scoring on the view
  view.addEventListener('pointerdown', e => {
    if (C.mode === 'calibrate') {
      const p = fromEvent(e), t = viewXf();
      let best = -1, bd = 1e9;
      C.cal.forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]) * t.k; if (d < bd) { bd = d; best = i; } });
      const b = view.getBoundingClientRect(), cssK = b.width / view.width;
      if (best >= 0 && bd * cssK < 44) { C.drag = { i: best, start: p, orig: C.cal[best].slice() }; view.setPointerCapture(e.pointerId); kick(); }
    }
  });
  view.addEventListener('pointermove', e => {
    if (!C.drag) return;
    const p = fromEvent(e), d = C.drag;
    // relative drag so the finger does not hide the point
    C.cal[d.i] = [d.orig[0] + (p[0] - d.start[0]), d.orig[1] + (p[1] - d.start[1])];
    try { setCal(C.cal); } catch (err) { }
  });
  view.addEventListener('pointerup', e => {
    if (C.drag) { C.drag = null; kick(); return; }
    if (C.mode === 'tap' && C.tapItem) {
      let p;
      if (C.straight && C.tapItem.rect) { // straightened view: canvas -> board mm -> camera image
        const b = view.getBoundingClientRect(), q = [(e.clientX - b.left) / b.width * view.width, (e.clientY - b.top) / b.height * view.height];
        p = C.cm.toImage(rectXf().fromCanvas(q));
      } else p = fromEvent(e);
      const it = C.tapItem; submitShot(it, p, 'tap', null); nextTap();
    }
  });

  /* ---------------- game hookup ---------------- */
  function hook(name) { const g = window[name]; if (g && g.onChange) g.onChange(onGame); else setTimeout(() => hook(name), 200); }
  hook('DartsGame'); if (window.DartsTest) hook('DartsTest');
  window.DartsCamera = { open() { openPanel(); }, hide: hidePanel, state: () => C, exportSession(rep) { if (!C.session) { say('Start the camera first: the export holds the camera session.'); return; } return exportSession(rep); }, _cfg: CFG };
})();
