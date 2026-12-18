// node web/test_games.js
const G = require('./games.js'), assert = require('assert');
const D = (num, mult) => ({ t: 'd', d: { num, mult } }), N = { t: 'n' };
const run = (id, n, opt, log) => G.replay(id, n, Object.assign(G.defaults(id), opt || {}), log);

// Around the world: same behaviour as the original V1 engine
{
  let r = run('atw', 2, {}, [D(1, 1), D(2, 3), D(5, 1), N, D(1, 2)]);
  assert.deepStrictEqual(r.st.ps.map(p => p.pos), [2, 1]); assert.strictEqual(r.cur, 1);
  r = run('atw', 1, { advance: 'mult' }, [D(1, 3), D(4, 2)]); assert.strictEqual(r.st.ps[0].pos, 5);
  r = run('atw', 1, { zone: 'double' }, [D(1, 1), D(1, 2)]); assert.strictEqual(r.st.ps[0].pos, 1);
  const log = []; for (let k = 1; k <= 20; k++) { log.push(D(k, 1)); if (k % 3 === 0) log.push(N); }
  log.push(D(25, 1)); r = run('atw', 1, { bull: 'inner' }, log.concat([])); assert.strictEqual(r.winner, null);
  r = run('atw', 1, {}, log); assert.strictEqual(r.winner, 0);
}
// X01: bust, double out, double in, checkout
{
  let r = run('x01', 1, { start: '301' }, [D(20, 3), D(20, 3), D(20, 3)]); assert.strictEqual(r.st.ps[0].score, 121);
  r = run('x01', 2, { start: '301' }, [D(20, 3), D(20, 3), D(20, 3), N, D(1, 1), N, D(20, 3), D(20, 3), D(1, 1)]); // 121 -> 1 is a bust with double out
  assert.strictEqual(r.st.ps[0].score, 121); assert.strictEqual(r.closed, true); assert.strictEqual(r.st.ps[0].darts, 5); // bust on the second dart, the third is not taken
  r = run('x01', 1, { start: '301', out: 'straight' }, [D(20, 3), D(20, 3), D(20, 3), N, D(20, 3), D(20, 3), D(1, 1)]); assert.strictEqual(r.st.ps[0].score, 0); assert.strictEqual(r.winner, 0);
  r = run('x01', 1, { start: '301', in: 'double' }, [D(20, 3), D(20, 2), D(20, 1)]); assert.strictEqual(r.st.ps[0].score, 241);
  // finish on a double; a single to zero is a bust
  r = run('x01', 1, { start: '301' }, [D(20, 3), D(20, 3), D(20, 3), N, D(19, 3), D(8, 3), N, D(20, 2)]); assert.strictEqual(r.st.ps[0].score, 0); assert.strictEqual(r.winner, 0);
  r = run('x01', 1, { start: '301' }, [D(20, 3), D(20, 3), D(20, 3), N, D(19, 3), D(8, 3), N, D(20, 1), D(20, 1)]); assert.strictEqual(r.st.ps[0].score, 40);
  assert.deepStrictEqual(G.checkout(170, 3, true), ['T20', 'T20', 'Bull']);
  assert.deepStrictEqual(G.checkout(40, 3, true), ['D20']);
  assert.strictEqual(G.checkout(169, 3, true), null);
  assert.strictEqual(G.checkout(100, 1, true), null);
  const c = G.checkout(61, 2, true); assert.strictEqual(c.length, 2); assert.strictEqual(c.reduce((s, x) => s + (x === 'Bull' ? 50 : x === '25' ? 25 : ({ S: 1, D: 2, T: 3 }[x[0]]) * +x.slice(1)), 0), 61); assert(c[1][0] === 'D' || c[1] === 'Bull');
}
// Cricket: marks, points, cut-throat, winner
{
  let r = run('cricket', 2, {}, [D(20, 3), D(20, 3), N, D(19, 1)]);
  assert.strictEqual(r.st.ps[0].marks[20], 3); assert.strictEqual(r.st.ps[0].pts, 60);
  r = run('cricket', 2, { mode: 'cut' }, [D(20, 3), D(20, 3)]); assert.strictEqual(r.st.ps[1].pts, 60); assert.strictEqual(r.st.ps[0].pts, 0);
  const all = [D(20, 3), D(19, 3), D(18, 3), N, N, D(17, 3), D(16, 3), D(15, 3), N, N, D(25, 2), D(25, 1)];
  r = run('cricket', 2, {}, all); assert.strictEqual(r.winner, 0);
  r = run('cricket', 2, {}, [N, D(20, 3), D(20, 3)].concat(all)); assert.strictEqual(r.winner, null, 'closed but behind on points');
}
// Killer: become killer, take lives, knock out, skip, win
{
  let r = run('killer', 3, { nums: [20, 1, 18] }, [D(20, 2), N, D(1, 1), N, D(18, 2), N, D(1, 2), D(1, 2), D(1, 2)]);
  assert.strictEqual(r.st.ps[0].killer, true); assert.strictEqual(r.st.ps[1].lives, 0); assert.strictEqual(r.st.ps[1].killer, false);
  r = run('killer', 3, { nums: [20, 1, 18] }, [D(20, 2), N, D(1, 1), N, D(18, 2), N, D(1, 2), D(1, 2), D(1, 2), N]);
  assert.strictEqual(r.cur, 2, 'knocked-out player is skipped');
  r = run('killer', 2, { nums: [20, 1], lives: '3' }, [D(20, 2), D(1, 2), D(1, 2), N, N, D(1, 2)]); assert.strictEqual(r.winner, 0);
  r = run('killer', 2, { nums: [20, 1], zone: 'any' }, [D(20, 1), D(1, 3)]); assert.strictEqual(r.winner, 0);
  r = run('killer', 2, { nums: [20, 1] }, [D(20, 2), D(20, 2)]); assert.strictEqual(r.st.ps[0].lives, 2, 'own double as killer costs a life');
  const dealt = G.GAMES.killer.deal(6); assert.strictEqual(new Set(dealt).size, 6);
}
// every game has the pieces the app uses
G.ORDER.forEach(id => { const g = G.GAMES[id]; ['init', 'dart', 'winner', 'aim', 'rule', 'card', 'quick', 'target', 'winLine'].forEach(k => assert.strictEqual(typeof g[k], 'function', id + '.' + k)); });
console.log('Games: all passed');
