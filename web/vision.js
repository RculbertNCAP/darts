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

  const api = { TRACK, createTracker, changedFrac, changeBox, mean, patchShift, median, invert3, calModel, defaultCal, rotateCal, rectify, boardCrop, decodeYolo, nmsPoints, pickCal, alternatives, newDart };
  if (typeof module !== 'undefined') module.exports = api; else root.DartsVision = api;
})(typeof window !== 'undefined' ? window : globalThis);
