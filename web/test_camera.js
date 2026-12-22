// node web/test_camera.js  [out.zip]   (writes a sample zip when a path is given)
const V = require('./vision.js'), S = require('./scoring.js'), Z = require('./zip.js');
const assert = require('assert'), fs = require('fs');

// ---- tracker: dart lands, hand wave, takeout ----
{
  const tr = V.createTracker(); let t = 0; const evs = [];
  const run = (n, o) => { for (let i = 0; i < n; i++) { t += 125; evs.push(...tr.step(Object.assign({ t }, o))); } };
  const quiet = (vsStable, vsEmpty) => run(5, { motion: 0, vsStable, vsEmpty });
  run(2, { motion: 0.02, vsStable: 0.02, vsEmpty: 0.02 }); quiet(0.01, 0.01);           // dart 1
  run(2, { motion: 0.02, vsStable: 0.1, vsEmpty: 0.1 }); quiet(0.0005, 0.01);           // a wave, nothing new
  run(2, { motion: 0.02, vsStable: 0.02, vsEmpty: 0.03 }); quiet(0.012, 0.02);          // dart 2
  run(2, { motion: 0.05, vsStable: 0.3, vsEmpty: 0.3 }); quiet(0.3, 0.3);               // person in front
  run(3, { motion: 0.05, vsStable: 0.02, vsEmpty: 0.0004 }); quiet(0.02, 0.0004);       // darts pulled
  const key = evs.filter(e => e !== 'moving');
  assert.deepStrictEqual(key, ['dart', 'nochange', 'dart', 'blocked', 'cleared']);
  assert.strictEqual(tr.darts, 0);
  // no fourth dart
  const t2 = V.createTracker(); let k = 0; const out = [];
  for (let d = 0; d < 4; d++) { for (let i = 0; i < 2; i++) out.push(...t2.step({ t: k += 125, motion: 0.02 })); for (let i = 0; i < 5; i++) out.push(...t2.step({ t: k += 125, motion: 0, vsStable: 0.01, vsEmpty: 0.05 })); }
  assert.deepStrictEqual(out.filter(e => e !== 'moving'), ['dart', 'dart', 'dart', 'blocked']);
}

// a dart that appears between two ticks, with no motion seen, is still counted
{
  const tr = V.createTracker(); let t = 0, ev = [];
  for (let i = 0; i < 6; i++) ev.push(...tr.step({ t: t += 125, motion: 0, vsStable: 0.003, vsEmpty: 0.003 }));
  assert.deepStrictEqual(ev, ['dart']);
}

// a lasting change that is not a dart (lights dimmed) is taken as the new baseline after a few settles
{
  const tr = V.createTracker(); let t = 0, ev = [];
  for (let i = 0; i < 40; i++) ev.push(...tr.step({ t: t += 125, motion: 0, vsStable: 0.2, vsEmpty: 0.2 }));
  assert.deepStrictEqual(ev.slice(0, 4), ['blocked', 'blocked', 'blocked', 'rebase']);
}

// ---- frame helpers ----
{
  const w = 40, h = 30, a = new Uint8Array(w * h).fill(100), b = a.slice();
  for (let y = 10; y < 14; y++) for (let x = 5; x < 20; x++) b[y * w + x] = 200;
  assert(Math.abs(V.changedFrac(a, b, 20) - 60 / 1200) < 1e-9);
  assert.deepStrictEqual(V.changeBox(a, b, w, h, 20), { x0: 6, y0: 10, x1: 19, y1: 13 });
  const dim = a.map(v => v * 0.8);
  assert.strictEqual(V.changedFrac(dim, a, 20, 0.8), 0); // exposure change is not motion
  // patch shift: textured frame moved by (3, -2)
  const fw = 80, fh = 60, f0 = new Uint8Array(fw * fh), f1 = new Uint8Array(fw * fh);
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) f0[y * fw + x] = (x * 37 + y * 91 + ((x * y) % 13) * 17) & 255;
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) { const sx = x - 3, sy = y + 2; f1[y * fw + x] = sx >= 0 && sy < fh ? f0[sy * fw + sx] : 0; }
  const pw = 12, ph = 12, px = 30, py = 20, p = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) p[y * pw + x] = f0[(py + y) * fw + px + x];
  const s = V.patchShift(p, pw, ph, px, py, f1, fw, fh, 6);
  assert.deepStrictEqual([s.dx, s.dy, s.cost], [3, -2, 0]);
}

// ---- calibration model round trip ----
{
  const cal = V.defaultCal(1080, 1920), cm = V.calModel(cal);
  const c = cm.toImage([0, 0]); assert(Math.hypot(c[0] - 540, c[1] - 960) < 1e-6);
  const b = cm.toBoard(cm.toImage([50, -120])); assert(Math.hypot(b[0] - 50, b[1] + 120) < 1e-6);
  const cr = V.boardCrop(cm); assert(Math.abs(cr.side * 0.74 / 2 - 1080 * 0.32) < 1e-6);
}

// ---- YOLO decode ----
{
  const n = 6, nc = 5, size = 800, out = new Float32Array((4 + nc) * n);
  const put = (i, x, y, cls, s) => { out[i] = x; out[n + i] = y; out[2 * n + i] = 20; out[3 * n + i] = 20; out[(4 + cls) * n + i] = s; };
  put(0, 400, 100, 1, 0.9); put(1, 402, 101, 1, 0.5); // duplicate cal1, lower score
  put(2, 400, 700, 2, 0.8); put(3, 100, 400, 3, 0.7); put(4, 700, 400, 0, 0.6); put(5, 300, 300, 0, 0.1); // last is below threshold
  const d = V.decodeYolo(out, n, nc, size);
  assert.strictEqual(d.length, 4);
  const pc = V.pickCal(d); assert.deepStrictEqual(pc.pts[0], [0.5, 0.125]); assert.strictEqual(pc.pts[3], null);
  assert.strictEqual(d.filter(x => x.cls === 'dart').length, 1);
}

// ---- alternatives near a wire, and none in the middle of a bed ----
{
  const a = V.alternatives(0, -109, 3); // 2 mm outside the treble ring on 20
  assert.strictEqual(a[0].label, 'S20'); assert(a.some(x => x.label === 'T20'));
  assert.deepStrictEqual(V.alternatives(0, -134, 3).map(x => x.label), ['S20']);
  const w = V.alternatives(130 * Math.sin(Math.PI / 20) - 0.5, -130 * Math.cos(Math.PI / 20), 2);
  assert.deepStrictEqual(w.map(x => x.label).sort(), ['S1', 'S20']);
}

// ---- new dart picks the one far from earlier darts ----
{
  const nd = V.newDart([{ p: [0, -103], conf: 0.9 }, { p: [40, -60], conf: 0.7 }], [[1, -104]]);
  assert.deepStrictEqual(nd.p, [40, -60]);
  assert.strictEqual(V.newDart([{ p: [0, -103], conf: 0.9 }], [[1, -104]]), null);
}

// ---- zip ----
{
  assert.strictEqual(Z.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const z = Z.makeZip([{ name: 'a.txt', data: 'hello' }, { name: 'dir/b.bin', data: new Uint8Array([1, 2, 3, 255]) }]);
  if (process.argv[2]) fs.writeFileSync(process.argv[2], z);
  assert.strictEqual(new DataView(z.buffer).getUint32(z.length - 22, true), 0x06054b50);
}
// ---- index.html script versions match the service worker's offline list ----
{
  const path = require('path'), html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const tags = [...html.matchAll(/<script src="([\w.]+\.js\?v=\d+)"/g)].map(m => m[1]);
  assert(tags.length >= 6, 'script tags');
  tags.forEach(t => assert(sw.includes("'./" + t + "'"), 'sw.js is missing ' + t));
  const v = new Set(tags.map(t => t.split('v=')[1])); assert.strictEqual(v.size, 1, 'one version for all scripts');
  assert(sw.includes("darts-v" + [...v][0] + "'"), 'sw cache name matches the script version');
}

// rotateCal: four quarter turns give back the same dots; one turn = board turned 90 degrees clockwise
{
  const S = require('./scoring.js');
  const cal = V.defaultCal(1000, 800);
  let c = cal; for (let k = 0; k < 4; k++) c = V.rotateCal(c);
  assert.deepStrictEqual(c, cal);
  const m = V.calModel(V.rotateCal(cal)), top = V.calModel(cal).toImage([0, -100]); // where 20 shows on screen
  const b = m.toBoard(top); // after one turn, the spot where 20 was on screen is now the 11 side: board (-100, 0)
  assert.ok(Math.abs(b[0] + 100) < 1e-6 && Math.abs(b[1]) < 1e-6, 'rotated calibration ' + b);
}
// rectify: straightened view samples the camera image through the calibration
{
  const w = 200, h = 160, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; data[o] = x; data[o + 1] = y; data[o + 2] = 7; data[o + 3] = 255; }
  // board mm -> image: x_img = 100 + x/2, y_img = 80 + y/2
  const Hi = [0.5, 0, 100, 0, 0.5, 80, 0, 0, 1];
  const out = V.rectify({ data, width: w, height: h }, Hi, 0, 0, 100, 20); // 10 mm per pixel
  const px = (i, j) => [out[(j * 20 + i) * 4], out[(j * 20 + i) * 4 + 1]];
  // output pixel (10, 10) centre = board (5, 5) mm -> image (102.5, 82.5) -> bilinear between pixel centres = 102, 82
  assert.deepStrictEqual(px(10, 10), [102, 82]);
  assert.deepStrictEqual(px(0, 0), [52, 32]);
  const far = V.rectify({ data, width: w, height: h }, Hi, 0, 0, 1000, 4);
  assert.strictEqual(far[0], 24, 'outside the image is dark');
}

// built-in board finder and tip finder on a synthetic camera picture
{
  const W = 900, H = 700, COL = { 0: [90, 82, 74], 1: [200, 54, 47], 2: [31, 138, 91], 3: [232, 220, 192], 4: [28, 31, 36] };
  // true board -> image: angled, slightly tilted, mild perspective
  const T = [1.35, 0.18, 455, -0.12, 1.55, 340, 0.0004, -0.0002, 1];
  const Ti = V.invert3(T), apply = (h, p) => S.applyH(h, p);
  const mark20 = (x, y) => { const r = Math.hypot(x, y), a = Math.atan2(x, -y) * 180 / Math.PI; return r > 186 && r < 206 && Math.abs(a) < 4; };
  function render(dart) {
    const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const q = apply(Ti, [x + 0.5, y + 0.5]), r = Math.hypot(q[0], q[1]);
      let c = r > 225 ? COL[0] : COL[V.expectedClass(q[0], q[1])];
      if (mark20(q[0], q[1])) c = [235, 235, 235]; // stand-in for the number 20
      if (dart) { // barrel from the tip outwards (4 mm wide), flight (24 mm wide) at the end, drawn in board mm
        const [tx, ty] = dart, dx = q[0] - tx, dy = q[1] - ty, along = (dx * 0.5 + dy * -0.866), across = Math.abs(dx * 0.866 + dy * 0.5);
        // the shaft (40-75 mm) is invisible, as a dark shaft on a black segment is: the dart shows as two pieces
        if (along >= 0 && along < 40 && across < 2) c = [170, 175, 182];
        if (along >= 75 && along < 110 && across < 4 + (along - 75) * 0.35) c = [30, 110, 220];
      }
      const o = (y * W + x) * 4; img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
    }
    return img;
  }
  const empty = render(null);
  const truth = S.CAL_CANON.map(c => apply(T, c));
  const fb = V.findBoard(empty, (x, y) => mark20(x, y) ? 1 : 0);
  assert.ok(fb.ok, 'board found: ' + fb.why);
  const err = Math.max(...fb.cal.map((p, i) => Math.hypot(p[0] - truth[i][0], p[1] - truth[i][1])));
  assert.ok(err < 3, 'calibration within 3 px, got ' + err.toFixed(2));
  const cm = V.calModel(fb.cal), crop = V.boardCrop(cm);
  for (const tipMm of [[0, -103], [57, 30], [-12, 160]]) {
    const r = V.findTip(empty, render(tipMm), cm, crop);
    assert.ok(r, 'tip found');
    const mm = cm.toBoard(r.p), e = Math.hypot(mm[0] - tipMm[0], mm[1] - tipMm[1]);
    assert.ok(e < 3, `tip within 3 mm at ${tipMm}, got ${e.toFixed(2)} (conf ${r.conf.toFixed(2)})`);
  }
}
console.log('Camera logic: all passed');
