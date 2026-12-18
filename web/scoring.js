// JS port of training/darts_scoring.py. Board mm, angles clockwise from top, y down.
(function (root) {
  const SEG = [20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5];
  const R = { bullIn: 6.35, bullOut: 15.9, trIn: 99, trOut: 107, dbIn: 162, dbOut: 170 };
  const RADII = [R.bullIn, R.bullOut, R.trIn, R.trOut, R.dbIn, R.dbOut];
  const CAL_ANGLES = [351, 171, 261, 81];
  const CLASSES = ['dart', 'cal1', 'cal2', 'cal3', 'cal4'];
  const rad = d => d * Math.PI / 180;
  const CAL_CANON = CAL_ANGLES.map(a => [R.dbOut * Math.sin(rad(a)), -R.dbOut * Math.cos(rad(a))]);

  function solve(A, b) { // gaussian elimination with partial pivoting
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      for (let r = i + 1; r < n; r++) {
        const f = A[r][i] / A[i][i];
        for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
        b[r] -= f * b[i];
      }
    }
    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
      x[i] = s / A[i][i];
    }
    return x;
  }
  function homography(src, dst = CAL_CANON) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solve(A, b); h.push(1);
    return h;
  }
  function applyH(h, [x, y]) {
    const w = h[6] * x + h[7] * y + h[8];
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  }
  function locate(x, y) {
    const r = Math.hypot(x, y);
    const a = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
    let num = SEG[Math.floor(((a + 9) % 360) / 18)], mult;
    if (r <= R.bullIn) { num = 25; mult = 2; }
    else if (r <= R.bullOut) { num = 25; mult = 1; }
    else if (r > R.dbOut) { num = 0; mult = 0; }
    else if (r >= R.trIn && r <= R.trOut) mult = 3;
    else if (r >= R.dbIn) mult = 2;
    else mult = 1;
    const radial = Math.min(...RADII.map(b => Math.abs(r - b)));
    let angular = Infinity;
    if (r > R.bullOut) { let o = a % 18; o = Math.min(o, 18 - o); angular = r * rad(9 - o); }
    return { num, mult, score: num * mult, r, margin: Math.min(radial, angular) };
  }
  function label(s) {
    if (s.num === 0) return 'Miss';
    if (s.num === 25) return s.mult === 2 ? 'Bull' : '25';
    return 'SDT'[s.mult - 1] + s.num;
  }
  function fillMissingCal(cal) {
    const miss = cal.map((p, i) => p ? -1 : i).filter(i => i >= 0);
    if (!miss.length) return cal.slice();
    if (miss.length > 1) return null;
    const k = miss[0], opp = [1, 0, 3, 2][k], other = k < 2 ? [2, 3] : [0, 1];
    const c = [(cal[other[0]][0] + cal[other[1]][0]) / 2, (cal[other[0]][1] + cal[other[1]][1]) / 2];
    const out = cal.slice(); out[k] = [2 * c[0] - cal[opp][0], 2 * c[1] - cal[opp][1]];
    return out;
  }
  const api = { SEG, R, CLASSES, CAL_CANON, homography, applyH, locate, label, fillMissingCal };
  if (typeof module !== 'undefined') module.exports = api; else root.DartsScoring = api;
})(typeof window !== 'undefined' ? window : globalThis);
