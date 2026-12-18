const S = require('./scoring.js'); const assert = require('assert');
const eq = (p, n, m) => assert.deepStrictEqual([p.num, p.mult], [n, m]);
eq(S.locate(0, -103), 20, 3); eq(S.locate(0, -166), 20, 2); eq(S.locate(103, 0), 6, 3);
eq(S.locate(0, 103), 3, 3); eq(S.locate(-103, 0), 11, 3); eq(S.locate(0, 0), 25, 2); eq(S.locate(0, -180), 0, 0);
// perspective round trip
const P = [[0.9,0.2,400],[-0.15,0.7,380],[0.0004,0.0009,1]];
const proj = ([x,y]) => { const w=P[2][0]*x+P[2][1]*y+P[2][2]; return [(P[0][0]*x+P[0][1]*y+P[0][2])/w,(P[1][0]*x+P[1][1]*y+P[1][2])/w]; };
const H = S.homography(S.CAL_CANON.map(proj));
S.SEG.forEach((n, i) => [[130,1],[103,3],[166,2]].forEach(([r, m]) => {
  const a = i * Math.PI / 10, b = [r*Math.sin(a), -r*Math.cos(a)];
  const back = S.applyH(H, proj(b)); eq(S.locate(back[0], back[1]), n, m); }));
// margin and missing-cal fill
assert(S.locate(130*Math.sin(Math.PI/20), -130*Math.cos(Math.PI/20)).margin < 1e-6);
const cal = [[0.435,0.129],[0.565,0.871],[0.129,0.565],[0.871,0.435]];
for (let k = 0; k < 4; k++) { const c = cal.slice(); c[k] = null; const f = S.fillMissingCal(c);
  assert(Math.hypot(f[k][0]-cal[k][0], f[k][1]-cal[k][1]) < 1e-3); }
assert.strictEqual(S.fillMissingCal([null,null,cal[2],cal[3]]), null);
console.log('JS scoring: all passed');
