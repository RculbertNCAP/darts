// Pure camera logic, no DOM: dart-tracking state machine, frame differencing,
// drift estimate, YOLO output decoding, crop geometry and near-wire alternatives.
// Tested in node with `node web/test_camera.js`.
(function (root) {
  const S = (typeof module !== 'undefined') ? require('./scoring.js') : root.DartsScoring;

  /* ---------------- tracker ----------------
     Fed one observation per tick (about 8 a second):
       { t, motion, vsStable, vsEmpty }
     motion:   share of ROI pixels that changed since the previous tick
     vsStable: share changed against the last settled frame (darts already in)
     vsEmpty:  share changed against the empty-board baseline
     Returns a list of events: 'moving', 'dart', 'nochange', 'cleared', 'blocked'.
     A 'dart' or 'cleared' event means the caller must take the current frame as the new stable frame. */
  const TRACK = {
    motionOn: 0.001,   // something is moving (a thin dart is about 0.3% of the board area)
    motionOff: 0.0006, // still again
    settleMs: 450,     // still for this long before judging
    noise: 0.0008,     // below this vs stable: nothing new (a wave, a bounce-out)
    dartMax: 0.06,     // a single dart changes at most this share of the board ROI
    empty: 0.0008,     // this close to the empty baseline: the board is clear (must be below one dart)
    maxDarts: 3,
    rebaseAfter: 4,    // this many 'blocked' settles in a row: accept the scene as the new baseline (light change, moved object)
  };
  function createTracker(opts) {
    const c = Object.assign({}, TRACK, opts || {});
    const st = { state: 'watch', darts: 0, since: 0, blocked: 0, cfg: c };
    st.step = function (o) {
      const ev = [];
      if (st.state === 'watch') {
        if (o.motion > c.motionOn) { st.state = 'moving'; ev.push('moving'); }
        else if (o.vsStable > c.noise || (st.darts > 0 && o.vsEmpty < c.empty)) { st.state = 'settling'; st.since = o.t; } // change seen without the motion
      } else if (st.state === 'moving') {
        if (o.motion < c.motionOff) { st.state = 'settling'; st.since = o.t; }
      } else if (st.state === 'settling') {
        if (o.motion > c.motionOn) { st.state = 'moving'; }
        else if (o.t - st.since >= c.settleMs) {
          st.state = 'watch';
          let e;
          if (st.darts > 0 && o.vsEmpty < c.empty) { st.darts = 0; e = 'cleared'; }
          else if (o.vsStable < c.noise) e = 'nochange';
          else if (o.vsStable <= c.dartMax && st.darts < c.maxDarts) { st.darts++; e = 'dart'; }
          else e = 'blocked'; // a hand, a person, darts half pulled: wait for the next settle
          st.blocked = e === 'blocked' ? st.blocked + 1 : 0;
          if (st.blocked >= c.rebaseAfter) { st.blocked = 0; e = 'rebase'; }
          ev.push(e);
        }
      }
      return ev;
    };
    st.reset = function (darts) { st.state = 'watch'; st.darts = darts || 0; st.blocked = 0; };
    return st;
  }

  /* ---------------- frames ----------------
     Frames are grayscale Uint8Arrays of w*h. */
  function changedFrac(a, b, thr, gain) {
    // gain: brightness ratio a/b, so auto exposure does not look like change
    const g = gain || 1, n = a.length;
    let c = 0;
    for (let i = 0; i < n; i++) if (Math.abs(a[i] - b[i] * g) > thr) c++;
    return c / n;
  }
  function mean(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function changeBox(a, b, w, h, thr, gain) {
    // bounding box of changed pixels (ignores isolated noise by needing 2 in a row)
    const g = gain || 1;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 1; x < w; x++) {
      const i = y * w + x;
      if (Math.abs(a[i] - b[i] * g) > thr && Math.abs(a[i - 1] - b[i - 1] * g) > thr) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return x1 < 0 ? null : { x0, y0, x1, y1 };
  }
  // Best integer shift (dx, dy) of patch p (pw*ph, taken at px,py in the reference frame)
  // inside frame f (fw*fh), searched within +-r. Returns {dx, dy, cost}.
  function patchShift(p, pw, ph, px, py, f, fw, fh, r) {
    let best = { dx: 0, dy: 0, cost: Infinity };
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const ox = px + dx, oy = py + dy;
      if (ox < 0 || oy < 0 || ox + pw > fw || oy + ph > fh) continue;
      let s = 0;
      for (let y = 0; y < ph; y++) {
        const fi = (oy + y) * fw + ox, pi = y * pw;
        for (let x = 0; x < pw; x++) s += Math.abs(f[fi + x] - p[pi + x]);
      }
      if (s < best.cost) best = { dx, dy, cost: s };
    }
    return best;
  }
  function median(v) { const s = v.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

  /* ---------------- calibration geometry ---------------- */
  function invert3(h) { // 9-array homography inverse
    const [a, b, c, d, e, f, g, k, i] = h;
    const A = e * i - f * k, B = -(d * i - f * g), C = d * k - e * g;
    const det = a * A + b * B + c * C;
    const m = [A, -(b * i - c * k), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * k - b * g), a * e - b * d];
    return m.map(x => x / det);
  }
  function calModel(cal) { // cal: 4 image points -> {H (image->board mm), Hi (board->image)}
    const H = S.homography(cal), Hi = invert3(H);
    return { H, Hi, toBoard: p => S.applyH(H, p), toImage: p => S.applyH(Hi, p) };
  }
  function defaultCal(w, h) { // face-on guess in the middle of the frame
    const r = Math.min(w, h) * 0.32;
    return S.CAL_CANON.map(([x, y]) => [w / 2 + x / 170 * r, h / 2 + y / 170 * r]);
  }
  // The four calibration points are 90 degrees apart, so turning the board a quarter turn on screen
  // only changes which dot sits where: each dot takes the place of its neighbour.
  // cal1..4 sit at 351, 171, 261, 81 degrees; one press = the picture turned 90 degrees clockwise.
  function rotateCal(cal) { return [cal[3], cal[2], cal[0], cal[1]].map(p => [p[0], p[1]]); }

  // Straightened view: an S x S picture of the board square centred on (cx, cy) mm with half-size R mm,
  // 20 at the top, sampled from the camera image through Hi (board mm -> image px), bilinear.
  // src: {data, width, height} (ImageData). Returns RGBA bytes.
  function rectify(src, Hi, cx, cy, R, S) {
    const out = new Uint8ClampedArray(S * S * 4), w = src.width, h = src.height, d = src.data, st = 2 * R / S;
    for (let j = 0; j < S; j++) {
      const Y = cy - R + (j + 0.5) * st;
      for (let i = 0; i < S; i++) {
        const X = cx - R + (i + 0.5) * st, o = (j * S + i) * 4;
        const ww = Hi[6] * X + Hi[7] * Y + Hi[8];
        const u = (Hi[0] * X + Hi[1] * Y + Hi[2]) / ww - 0.5, v = (Hi[3] * X + Hi[4] * Y + Hi[5]) / ww - 0.5;
        out[o + 3] = 255;
        if (!(u >= 0 && v >= 0 && u < w - 1 && v < h - 1)) { out[o] = out[o + 1] = out[o + 2] = 24; continue; }
        const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, a = (y0 * w + x0) * 4, b = a + w * 4;
        for (let c = 0; c < 3; c++) {
          const top = d[a + c] + (d[a + 4 + c] - d[a + c]) * fx, bot = d[b + c] + (d[b + 4 + c] - d[b + c]) * fx;
          out[o + c] = top + (bot - top) * fy;
        }
      }
    }
    return out;
  }

  /* ---------------- built-in board finder (no model) ----------------
     Finds the board from its colours: the outer red/green ring gives an ellipse, the red/green
     alternation gives the rotation up to 36 degrees, the number ring picks which red segment is 20,
     then the full template (rings, segment colours, wires) is snapped onto the picture. */
  // colour class: 0 other, 1 red, 2 green, 3 light (cream/white), 4 dark
  function colorClass(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
    if (mx < 75) return 4;
    if (sat > 0.35) {
      const d = mx - mn;
      let h = mx === r ? ((g - b) / d) * 60 : mx === g ? (2 + (b - r) / d) * 60 : (4 + (r - g) / d) * 60;
      if (h < 0) h += 360;
      if (h < 22 || h > 330) return 1;
      if (h > 80 && h < 190) return 2;
    }
    if (sat < 0.42 && mx > 125) return 3;
    return 0;
  }
  // what a standard board shows at board point (x, y) mm (20 at the top, 20 has red rings)
  function expectedClass(x, y) {
    const r = Math.hypot(x, y);
    if (r < 6.35) return 1; if (r < 15.9) return 2; if (r > 170) return 4;
    let a = Math.atan2(x, -y) * 180 / Math.PI; if (a < 0) a += 360;
    const even = Math.floor(((a + 9) % 360) / 18) % 2 === 0;
    if ((r > 99 && r < 107) || r > 162) return even ? 1 : 2;
    return even ? 4 : 3;
  }
  function pixClass(img, x, y) {
    const xi = x | 0, yi = y | 0;
    if (xi < 0 || yi < 0 || xi >= img.width || yi >= img.height) return 0;
    const o = (yi * img.width + xi) * 4, d = img.data;
    return colorClass(d[o], d[o + 1], d[o + 2]);
  }
  function pixGray(img, x, y) {
    const xi = x | 0, yi = y | 0;
    if (xi < 0 || yi < 0 || xi >= img.width || yi >= img.height) return 0;
    const o = (yi * img.width + xi) * 4, d = img.data;
    return 0.3 * d[o] + 0.59 * d[o + 1] + 0.11 * d[o + 2];
  }
  function solve(M, v) { // Gaussian elimination, small dense systems
    const n = v.length, A = M.map((r, i) => r.concat([v[i]]));
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      if (Math.abs(A[p][c]) < 1e-12) return null;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
    }
    return A.map((r, i) => r[n] / r[i]);
  }
  function fitConic(pts) { // A x2 + B xy + C y2 + D x + E y = 1, least squares
    const M = [0, 1, 2, 3, 4].map(() => [0, 0, 0, 0, 0]), v = [0, 0, 0, 0, 0];
    for (const [x, y] of pts) {
      const r = [x * x, x * y, y * y, x, y];
      for (let i = 0; i < 5; i++) { v[i] += r[i]; for (let j = 0; j < 5; j++) M[i][j] += r[i] * r[j]; }
    }
    return solve(M, v);
  }
  function conicDist(q, [x, y]) { // approximate geometric distance to the conic
    const f = q[0] * x * x + q[1] * x * y + q[2] * y * y + q[3] * x + q[4] * y - 1;
    const gx = 2 * q[0] * x + q[1] * y + q[3], gy = q[1] * x + 2 * q[2] * y + q[4];
    return Math.abs(f) / (Math.hypot(gx, gy) || 1e-9);
  }
  function conicEllipse(q) { // -> {c: [x, y], L: 2x2 (unit circle -> ellipse)} or null
    const [A, B, Cc, D, E] = q;
    if (B * B - 4 * A * Cc >= 0) return null;
    const c = solve([[2 * A, B], [B, 2 * Cc]], [-D, -E]); if (!c) return null;
    const F0 = A * c[0] * c[0] + B * c[0] * c[1] + Cc * c[1] * c[1] + D * c[0] + E * c[1] - 1;
    if (F0 >= 0) return null;
    const a = A / -F0, b = B / 2 / -F0, d = Cc / -F0; // Q = [[a, b], [b, d]]
    const tr = a + d, dt = a * d - b * b, disc = Math.sqrt(Math.max(0, tr * tr / 4 - dt));
    const l1 = tr / 2 + disc, l2 = tr / 2 - disc; if (l2 <= 0) return null;
    let v1 = Math.abs(b) > 1e-12 ? [l1 - d, b] : (a >= d ? [1, 0] : [0, 1]);
    const n1 = Math.hypot(v1[0], v1[1]); v1 = [v1[0] / n1, v1[1] / n1]; const v2 = [-v1[1], v1[0]];
    const s1 = 1 / Math.sqrt(l1), s2 = 1 / Math.sqrt(l2);
    const L = [[s1 * v1[0] * v1[0] + s2 * v2[0] * v2[0], s1 * v1[0] * v1[1] + s2 * v2[0] * v2[1]],
               [s1 * v1[0] * v1[1] + s2 * v2[0] * v2[1], s1 * v1[1] * v1[1] + s2 * v2[1] * v2[1]]];
    return { c, L, axes: [s1, s2] };
  }
  function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  // board mm -> image for an ellipse fit and a rotation phi (degrees, clockwise)
  function ellipseMap(el, phi) {
    const co = Math.cos(phi * Math.PI / 180), si = Math.sin(phi * Math.PI / 180), L = el.L;
    return q => { const x = (q[0] * co - q[1] * si) / 170, y = (q[0] * si + q[1] * co) / 170;
      return [el.c[0] + L[0][0] * x + L[0][1] * y, el.c[1] + L[1][0] * x + L[1][1] * y]; };
  }
  // sample points (board mm) with the class a standard board shows there, close to the wires so the fit locks on
  const SNAP_PTS = (() => {
    const out = [[0, 0, 1]];
    for (let i = 0; i < 12; i++) for (const r of [4.8, 7.9, 14.4, 17.4]) { const a = i * 30 * Math.PI / 180, x = r * Math.sin(a), y = -r * Math.cos(a); out.push([x, y, expectedClass(x, y)]); }
    // pairs straddling every ring edge (1.2 mm each side) and every wire (about 1.5 mm each side)
    for (let k = 0; k < 20; k++) for (const da of [0, -4, 4, -8.3, 8.3]) for (const r of [40, 97.8, 100.2, 105.8, 108.2, 135, 160.8, 163.2, 168.8, 171.2]) {
      const a = (k * 18 + da) * Math.PI / 180, x = r * Math.sin(a), y = -r * Math.cos(a);
      out.push([x, y, expectedClass(x, y)]);
    }
    return out;
  })();
  function snapScore(img, cal) {
    let H; try { H = calModel(cal); } catch (e) { return -1; }
    let s = 0;
    for (const [x, y, c] of SNAP_PTS) { const p = H.toImage([x, y]); if (pixClass(img, p[0], p[1]) === c) s++; }
    return s;
  }
  function snapCal(img, cal, step0) { // pattern search on the 4 calibration points (8 numbers)
    let cur = cal.map(p => p.slice()), best = snapScore(img, cur), step = step0, evals = 0;
    while (step > 0.2 && evals < 3000) {
      let moved = false;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) for (const sg of [1, -1]) {
        const t = cur.map(p => p.slice()); t[i][j] += sg * step; evals++;
        const sc = snapScore(img, t); if (sc > best) { best = sc; cur = t; moved = true; }
      }
      if (!moved) step /= 2;
    }
    return { cal: cur, score: best / SNAP_PTS.length };
  }
  // img: ImageData of the camera frame. numT(x, y) -> brightness 0..1 of the number ring template at board mm.
  function findBoard(img, numT) {
    const W = img.width, Hh = img.height, f = Math.max(1, Math.max(W, Hh) / 360);
    const w = Math.floor(W / f), h = Math.floor(Hh / f), cls = new Uint8Array(w * h);
    const xs = [], ys = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = pixClass(img, (x + 0.5) * f, (y + 0.5) * f); cls[y * w + x] = c;
      if (c === 1 || c === 2) { xs.push(x + 0.5); ys.push(y + 0.5); }
    }
    if (xs.length < 150) return { ok: false, why: 'no red and green rings in view' };
    const cx = median(xs), cy = median(ys), maxR = Math.hypot(w, h) / 2;
    // outermost red/green pixel along rays from the middle = outer edge of the double ring
    const edge = [];
    for (let i = 0; i < 240; i++) {
      const a = i / 240 * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a); let last = -1;
      for (let r = 2; r < maxR; r += 0.6) {
        const x = cx + dx * r, y = cy + dy * r; if (x < 0 || y < 0 || x >= w || y >= h) break;
        const c = cls[(y | 0) * w + (x | 0)]; if (c === 1 || c === 2) last = r;
      }
      if (last > 0) edge.push([dx * (last + 0.5), dy * (last + 0.5)]); // relative to (cx, cy)
    }
    if (edge.length < 40) return { ok: false, why: 'board edge not found' };
    const rnd = rng(12345); let bestIn = null;
    for (let it = 0; it < 400; it++) {
      const s5 = []; for (let k = 0; k < 5; k++) s5.push(edge[(rnd() * edge.length) | 0]);
      const q = fitConic(s5); if (!q || !conicEllipse(q)) continue;
      const inl = edge.filter(p => conicDist(q, p) < 1.5);
      if (!bestIn || inl.length > bestIn.length) bestIn = inl;
    }
    if (!bestIn || bestIn.length < edge.length * 0.4) return { ok: false, why: 'board outline unclear' };
    const q = fitConic(bestIn), el0 = q && conicEllipse(q);
    if (!el0) return { ok: false, why: 'board outline unclear' };
    const el = { c: [(el0.c[0] + cx) * f, (el0.c[1] + cy) * f], L: el0.L.map(r => r.map(v => v * f)) };
    if (Math.min(el0.axes[0], el0.axes[1]) * f < 60) return { ok: false, why: 'board too small in the picture' };
    // rotation up to 36 degrees from the red/green alternation in the double and treble rings
    const m0 = ellipseMap(el, 0), sig = [];
    for (let i = 0; i < 720; i++) {
      const a = i / 2 * Math.PI / 180; let v = 0;
      for (const r of [103, 166]) { const p = m0([r * Math.sin(a), -r * Math.cos(a)]), c = pixClass(img, p[0], p[1]); v += c === 1 ? 1 : c === 2 ? -1 : 0; }
      sig.push(v);
    }
    let phi0 = 0, bs = -1e9;
    for (let ph = 0; ph < 36; ph += 0.5) {
      let sc = 0;
      for (let i = 0; i < 720; i++) { let b = i / 2 - ph; b = ((b % 360) + 360) % 360; sc += sig[i] * (Math.floor(((b + 9) % 360) / 18) % 2 === 0 ? 1 : -1); }
      if (sc > bs) { bs = sc; phi0 = ph; }
    }
    // which of the 10 red segments is 20: compare the number ring with the template
    // numT: one template function or several (boards print numbers upright or facing the centre); best one wins
    const temps = Array.isArray(numT) ? numT : numT ? [numT] : [];
    let cand = [];
    for (let k = 0; k < 10; k++) {
      const phi = phi0 + 36 * k, m = ellipseMap(el, phi), gs = [], pts = [];
      for (let r = 176; r <= 216; r += 2) for (let i = 0; i < 720; i++) {
        const a = i / 2 * Math.PI / 180, x = r * Math.sin(a), y = -r * Math.cos(a), p = m([x, y]);
        gs.push(pixGray(img, p[0], p[1])); pts.push([x, y]);
      }
      let best = 0;
      for (const T of temps) {
        let n = gs.length, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
        for (let j = 0; j < n; j++) { const g = gs[j], t = T(pts[j][0], pts[j][1]); sa += g; sb += t; saa += g * g; sbb += t * t; sab += g * t; }
        const cov = sab / n - sa * sb / (n * n), den = Math.sqrt(Math.max(1e-9, (saa / n - (sa / n) ** 2) * (sbb / n - (sb / n) ** 2)));
        best = Math.max(best, cov / den);
      }
      cand.push({ phi, ncc: best });
    }
    cand.sort((a, b) => b.ncc - a.ncc);
    const numConf = cand.length > 1 && cand[0].ncc > 0 ? (cand[0].ncc - cand[1].ncc) / cand[0].ncc : 0;
    const m = ellipseMap(el, cand[0].phi);
    const start = S.CAL_CANON.map(c => m(c));
    const snapped = snapCal(img, start, Math.max(2, Math.max(el0.axes[0], el0.axes[1]) * f * 0.015));
    return { ok: snapped.score > 0.7, why: snapped.score > 0.7 ? '' : 'the template did not fit well', cal: snapped.cal, fit: snapped.score, numConf, ncc: cand[0].ncc };
  }

  /* ---------------- built-in dart tip finder (no model) ----------------
     Compares the frame before and after the dart over the board, keeps the biggest changed
     shape (the new dart), finds its long axis, takes the narrow end as the tip (the flight end is wide),
     then zooms to full resolution to place the tip where the dart enters the board. */
  function findTip(before, after, cm, crop) {
    const W = after.width, Hh = after.height, f = Math.max(1, crop.side / 360);
    const x0 = Math.max(0, crop.x), y0 = Math.max(0, crop.y), x1 = Math.min(W, crop.x + crop.side), y1 = Math.min(Hh, crop.y + crop.side);
    const gw = Math.floor((x1 - x0) / f), gh = Math.floor((y1 - y0) / f);
    if (gw < 10 || gh < 10) return null;
    const A = after.data, B = before.data;
    let ma = 0, mb = 0;
    for (let y = 0; y < gh; y += 3) for (let x = 0; x < gw; x += 3) { const o = (((y0 + (y + 0.5) * f) | 0) * W + ((x0 + (x + 0.5) * f) | 0)) * 4; ma += A[o] + A[o + 1] + A[o + 2]; mb += B[o] + B[o + 1] + B[o + 2]; }
    const gain = mb > 0 ? ma / mb : 1;
    const diffAt = o => Math.abs(A[o] - gain * B[o]) + Math.abs(A[o + 1] - gain * B[o + 1]) + Math.abs(A[o + 2] - gain * B[o + 2]);
    const d = new Float32Array(gw * gh), inB = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const px = x0 + (x + 0.5) * f, py = y0 + (y + 0.5) * f, q = cm.toBoard([px, py]);
      if (Math.hypot(q[0], q[1]) > 240) continue;
      inB[y * gw + x] = 1; d[y * gw + x] = diffAt(((py | 0) * W + (px | 0)) * 4);
    }
    const sorted = Array.from(d).filter((v, i) => inB[i]).sort((a, b) => a - b);
    const thr = Math.max(60, 5 * (sorted[sorted.length >> 1] || 0));
    const mask = new Uint8Array(gw * gh); for (let i = 0; i < d.length; i++) mask[i] = inB[i] && d[i] > thr ? 1 : 0;
    // connected shapes; the dart can show as several pieces (a dark shaft on a black segment
    // breaks it up), so pieces within 45 mm (a shaft length) of the biggest one are joined to it
    const lab = new Int32Array(gw * gh), comps = []; let best = null, id = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || lab[i]) continue;
      id++; const st = [i], px = []; lab[i] = id;
      while (st.length) {
        const j = st.pop(), x = j % gw, y = (j / gw) | 0; px.push(j);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const k = ny * gw + nx; if (mask[k] && !lab[k]) { lab[k] = id; st.push(k); }
        }
      }
      comps.push(px); if (!best || px.length > best.length) best = px;
    }
    if (!best || best.length < 8) return null;
    const gap = 45 / (459 / crop.side * f); // cells for 45 mm, a whole shaft (the crop is about 459 mm across)
    const used = new Set([best]); let joined = best.slice(), grew = true;
    while (grew) {
      grew = false;
      for (const cpx of comps) {
        if (used.has(cpx) || cpx.length < 3) continue;
        let near = false;
        for (let i = 0; i < cpx.length && !near; i += 2) { const x = cpx[i] % gw, y = (cpx[i] / gw) | 0;
          for (let j = 0; j < joined.length; j += 2) { const dx = joined[j] % gw - x, dy = ((joined[j] / gw) | 0) - y; if (dx * dx + dy * dy < gap * gap) { near = true; break; } } }
        if (near) { used.add(cpx); joined = joined.concat(cpx); grew = true; }
      }
    }
    best = joined;
    if (best.length < 12) return null;
    let mx = 0, my = 0; for (const j of best) { mx += j % gw; my += (j / gw) | 0; } mx /= best.length; my /= best.length;
    let sxx = 0, sxy = 0, syy = 0; for (const j of best) { const x = j % gw - mx, y = ((j / gw) | 0) - my; sxx += x * x; sxy += x * y; syy += y * y; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), u = [Math.cos(ang), Math.sin(ang)], v = [-u[1], u[0]];
    let tmin = 1e9, tmax = -1e9; const tv = best.map(j => { const x = j % gw - mx, y = ((j / gw) | 0) - my, t = x * u[0] + y * u[1]; tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); return [t, x * v[0] + y * v[1]]; });
    const len = tmax - tmin; if (len < 4) return null;
    const widthAt = (lo, hi) => { let a = 1e9, b = -1e9, n = 0; for (const [t, s] of tv) if (t >= lo && t <= hi) { a = Math.min(a, s); b = Math.max(b, s); n++; } return n ? b - a + 1 : 0; };
    const wLo = widthAt(tmin, tmin + 0.3 * len), wHi = widthAt(tmax - 0.3 * len, tmax);
    const tipLow = wLo <= wHi, dir = tipLow ? [-u[0], -u[1]] : u; // pointing from the middle to the tip
    // grid estimate of the tip, then refine at full resolution
    const tEnd = tipLow ? tmin : tmax;
    let ex = 0, ey = 0, en = 0;
    best.forEach((j, i) => { if (Math.abs(tv[i][0] - tEnd) <= 1.5) { ex += j % gw; ey += (j / gw) | 0; en++; } });
    let tip = [x0 + (ex / en + 0.5) * f, y0 + (ey / en + 0.5) * f];
    const win = Math.ceil(3 * f + 6), fthr = thr;
    let bestP = -1e9, pts = [];
    for (let y = Math.max(0, (tip[1] - win) | 0); y < Math.min(Hh, tip[1] + win); y++) for (let x = Math.max(0, (tip[0] - win) | 0); x < Math.min(W, tip[0] + win); x++) {
      if (diffAt((y * W + x) * 4) <= fthr) continue;
      const pr = (x - tip[0]) * dir[0] + (y - tip[1]) * dir[1]; pts.push([x + 0.5, y + 0.5, pr]); bestP = Math.max(bestP, pr);
    }
    const ends = pts.filter(p => p[2] >= bestP - 1.5);
    if (ends.length) tip = [ends.reduce((s, p) => s + p[0], 0) / ends.length, ends.reduce((s, p) => s + p[1], 0) / ends.length];
    const wTip = Math.min(wLo, wHi), wFl = Math.max(wLo, wHi);
    if (len < 2 * wFl) return null; // not long and thin: a shadow, a hand or a light change, not a dart
    const conf = Math.max(0, Math.min(1, 0.15 + 0.45 * (1 - wTip / Math.max(wFl, 1)) + 0.4 * Math.min(1, len / (3 * Math.max(wFl, 1)))));
    return { p: tip, conf, len: len * f, area: best.length, thr, wLo, wHi, pieces: used.size };
  }

  // Square crop around the board, sized like the DeepDarts training crops
  // (outer double ring about 0.74 of the crop width).
  function boardCrop(cm) {
    const c = cm.toImage([0, 0]);
    let r = 0;
    for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, p = cm.toImage([170 * Math.sin(a), -170 * Math.cos(a)]); r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1])); }
    const side = 2 * r / 0.74;
    return { x: c[0] - side / 2, y: c[1] - side / 2, side };
  }

  /* ---------------- detector output ----------------
     YOLOv8 export: output [1, 4 + nc, N], rows cx, cy, w, h, then one score per class, in input pixels. */
  function decodeYolo(out, n, nc, size, thr) {
    const t = thr || { dart: 0.25, cal: 0.2 }, dets = [];
    for (let i = 0; i < n; i++) {
      let bc = 0, bs = -1;
      for (let c = 0; c < nc; c++) { const s = out[(4 + c) * n + i]; if (s > bs) { bs = s; bc = c; } }
      if (bs < (bc === 0 ? t.dart : t.cal)) continue;
      dets.push({ cls: S.CLASSES[bc], conf: bs, x: out[i] / size, y: out[n + i] / size });
    }
    return nmsPoints(dets, 0.015);
  }
  function nmsPoints(dets, dist) {
    const keep = [];
    dets.slice().sort((a, b) => b.conf - a.conf).forEach(d => {
      if (!keep.some(k => k.cls === d.cls && Math.hypot(k.x - d.x, k.y - d.y) < dist)) keep.push(d);
    });
    return keep;
  }
  function pickCal(dets) {
    const best = [null, null, null, null], conf = [-1, -1, -1, -1];
    dets.forEach(d => { const k = S.CLASSES.indexOf(d.cls) - 1; if (k >= 0 && d.conf > conf[k]) { conf[k] = d.conf; best[k] = [d.x, d.y]; } });
    return { pts: best, conf };
  }

  /* ---------------- near-wire alternatives ----------------
     Segments within r mm of the point, most likely first. Used for the one-tap check. */
  function alternatives(x, y, r) {
    const rr = r || 3, seen = new Map();
    const add = (s, w) => { const k = S.label(s); const e = seen.get(k); if (e) e.w += w; else seen.set(k, { num: s.num, mult: s.mult, label: k, w }); };
    add(S.locate(x, y), 100);
    for (const f of [0.5, 1]) for (let i = 0; i < 24; i++) {
      const a = i * Math.PI / 12; add(S.locate(x + rr * f * Math.cos(a), y + rr * f * Math.sin(a)), 1 / f);
    }
    return [...seen.values()].sort((a, b) => b.w - a.w);
  }

  // Pick the dart that is new compared with the darts already scored this turn (board mm).
  function newDart(dartsMm, prevMm, minMm) {
    const m = minMm || 12;
    let best = null;
    dartsMm.forEach(d => {
      const dist = prevMm.length ? Math.min(...prevMm.map(p => Math.hypot(p[0] - d.p[0], p[1] - d.p[1]))) : Infinity;
      if (dist >= m && (best === null || d.conf > best.conf)) best = d;
    });
    return best;
  }

  const api = { TRACK, createTracker, changedFrac, changeBox, mean, patchShift, median, invert3, calModel, defaultCal, rotateCal, rectify, colorClass, expectedClass, findBoard, findTip, snapScore, boardCrop, decodeYolo, nmsPoints, pickCal, alternatives, newDart };
  if (typeof module !== 'undefined') module.exports = api; else root.DartsVision = api;
})(typeof window !== 'undefined' ? window : globalThis);
