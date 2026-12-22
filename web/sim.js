/* Simulated camera for testing on a desktop: open index.html?sim=1
   Draws a dartboard seen at an angle, with buttons to throw a dart, pull the darts
   and bump the board. DartsSim.truth lists where the darts really are. */
(function () {
  if (!/[?&]sim\b/.test(location.search)) { window.DartsSim = { enabled: false }; return; }
  const SEG = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const W = 1080, H = 1440;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  // board mm -> image: about 30 degrees to the side (x squashed), slight tilt and skew
  const RADIAL = /[?&]radial=1/.test(location.search);
  const M = { a: 2.05, b: 0.12, c: 0.28, d: 2.3, e: 560, f: 700 };
  // ?sim=1&rot=90 turns the board on screen (phone on its side), in degrees clockwise
  const rot = +((location.search.match(/[?&]rot=(-?\d+)/) || [])[1] || 0) * Math.PI / 180;
  if (rot) { const co = Math.cos(rot), si = Math.sin(rot), a = M.a, b = M.b, c = M.c, d = M.d;
    M.a = a * co + c * si; M.c = -a * si + c * co; M.b = b * co + d * si; M.d = -b * si + d * co; }
  const darts = []; let bump = [0, 0], dirty = true;
  const wall = document.createElement('canvas'); wall.width = W; wall.height = H;
  (function () { const w = wall.getContext('2d'); w.fillStyle = '#5b5148'; w.fillRect(0, 0, W, H); let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 2500; i++) { w.fillStyle = `rgba(${rnd() > .5 ? 255 : 0},${rnd() > .5 ? 255 : 0},${rnd() > .5 ? 255 : 0},.06)`; w.fillRect(rnd() * W, rnd() * H, 4 + rnd() * 30, 4 + rnd() * 30); } })();
  function wedge(r1, r2, a1, a2) {
    const t1 = (a1 - 90) * Math.PI / 180, t2 = (a2 - 90) * Math.PI / 180;
    x.beginPath(); x.arc(0, 0, r2, t1, t2); x.arc(0, 0, r1, t2, t1, true); x.closePath();
  }
  function draw() {
    x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(wall, 0, 0);
    x.setTransform(M.a, M.b, M.c, M.d, M.e + bump[0], M.f + bump[1]);
    x.fillStyle = '#111'; x.beginPath(); x.arc(0, 0, 225, 0, 7); x.fill();
    for (let i = 0; i < 20; i++) {
      const a1 = i * 18 - 9, a2 = i * 18 + 9, dark = i % 2 === 0;
      const single = dark ? '#1c1f24' : '#e8dcc0', ring = dark ? '#c8362f' : '#1f8a5b';
      x.fillStyle = single; wedge(15.9, 99, a1, a2); x.fill(); wedge(107, 162, a1, a2); x.fill();
      x.fillStyle = ring; wedge(99, 107, a1, a2); x.fill(); wedge(162, 170, a1, a2); x.fill();
    }
    x.fillStyle = '#1f8a5b'; x.beginPath(); x.arc(0, 0, 15.9, 0, 7); x.fill();
    x.fillStyle = '#c8362f'; x.beginPath(); x.arc(0, 0, 6.35, 0, 7); x.fill();
    x.strokeStyle = '#c0c4ca'; x.lineWidth = 0.9;
    [15.9, 99, 107, 162, 170].forEach(r => { x.beginPath(); x.arc(0, 0, r, 0, 7); x.stroke(); });
    for (let i = 0; i < 20; i++) { const t = (i * 18 - 9) * Math.PI / 180; x.beginPath(); x.moveTo(15.9 * Math.sin(t), -15.9 * Math.cos(t)); x.lineTo(170 * Math.sin(t), -170 * Math.cos(t)); x.stroke(); }
    x.fillStyle = '#eee'; x.font = 'bold 22px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let i = 0; i < 20; i++) { const t = i * 18 * Math.PI / 180; // ?radial=1: numbers face the centre, as on some boards
      if (RADIAL) { x.save(); x.translate(196 * Math.sin(t), -196 * Math.cos(t)); x.rotate(t); x.fillText(SEG[i], 0, 0); x.restore(); }
      else x.fillText(SEG[i], 196 * Math.sin(t), -196 * Math.cos(t)); }
    darts.forEach(([dx, dy]) => { // barrel up and to the right of the tip, flight at the end
      x.strokeStyle = '#9aa3ad'; x.lineWidth = 5; x.beginPath(); x.moveTo(dx, dy); x.lineTo(dx + 22, dy - 40); x.stroke();
      x.strokeStyle = '#333'; x.lineWidth = 3; x.beginPath(); x.moveTo(dx + 22, dy - 40); x.lineTo(dx + 34, dy - 62); x.stroke();
      x.fillStyle = '#1f6fd1'; x.beginPath(); x.moveTo(dx + 34, dy - 62); x.lineTo(dx + 26, dy - 84); x.lineTo(dx + 50, dy - 80); x.closePath(); x.fill();
      x.fillStyle = '#ddd'; x.beginPath(); x.arc(dx, dy, 1.2, 0, 7); x.fill();
    });
    dirty = false;
  }
  setInterval(() => { draw(); }, 66);
  const img = ([bx, by]) => [M.a * bx + M.c * by + M.e + bump[0], M.b * bx + M.d * by + M.f + bump[1]];
  function throwAt(bx, by) { darts.push([bx, by]); }
  function throwRandom() { const r = Math.sqrt(Math.random()) * 175, a = Math.random() * Math.PI * 2; throwAt(r * Math.sin(a), -r * Math.cos(a)); }
  const ui = document.createElement('div');
  ui.style.cssText = 'position:fixed;left:8px;top:50%;z-index:60;display:flex;flex-direction:column;gap:6px';
  ui.innerHTML = '<b style="color:#fff;font:700 12px system-ui">SIM</b><button data-s="t">Throw</button><button data-s="t20">T20</button><button data-s="p">Pull darts</button><button data-s="b">Bump board</button>';
  ui.addEventListener('click', e => { const s = e.target.dataset.s; if (s === 't') throwRandom(); if (s === 't20') throwAt(0, -103); if (s === 'p') darts.length = 0; if (s === 'b') bump = [bump[0] + 8, bump[1] + 5]; });
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(ui));
  if (document.body) document.body.appendChild(ui);
  window.DartsSim = {
    enabled: true, canvas: cv, truth: darts, toImage: img, throwAt, throwRandom, pull() { darts.length = 0; }, bump(dx, dy) { bump = [bump[0] + dx, bump[1] + dy]; },
    calTruth() { return [351, 171, 261, 81].map(a => img([170 * Math.sin(a * Math.PI / 180), -170 * Math.cos(a * Math.PI / 180)])); },
    stream() { draw(); return cv.captureStream(15); },
  };
})();
