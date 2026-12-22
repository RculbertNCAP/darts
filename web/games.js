/* ============================================================
   Game rules, pure (no DOM). Tested with `node web/test_games.js`.
   A game is replayed from the event log, so Undo and Fix are edits to the log.
   Log events: {t:'d', d:{num, mult}} a dart, {t:'n'} next player.
   Each game: id, name, blurb, options, init(n, opt), dart(st, cur, d, turn) -> {good, note, bust},
   winner(st) -> index or null, out(st, i) (player skipped), aim(st, cur), rule(opt),
   card(st, i, h) -> {line, html}, quick(st, cur) -> buttons, target(st, cur), winLine(st, i), bust(st, cur, n).
   ============================================================ */
(function (root) {
  const SEG = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const val = d => d.num === 25 ? 25 * d.mult : d.num * d.mult;
  const isDouble = d => d.mult === 2 && d.num > 0; // includes the bullseye
  const lab = d => d.num === 0 ? 'Miss' : d.num === 25 ? (d.mult === 2 ? 'Bull' : '25') : 'SDT'[d.mult - 1] + d.num;
  const clone = o => JSON.parse(JSON.stringify(o));

  /* ---------------- Around the world ---------------- */
  const atw = {
    id: 'atw', name: 'Around the world', min: 1,
    blurb: 'Hit 1 through 20 in order, then the bullseye. First to finish wins.',
    options: [
      { key: 'zone', label: 'What counts as a hit', def: 'any', choices: [['any', 'Any part'], ['double', 'Doubles only'], ['triple', 'Trebles only']] },
      { key: 'advance', label: 'How far a hit moves you', def: 'one', choices: [['one', 'One number'], ['mult', 'Double +2, treble +3']], note: 'Jumps stop at the bullseye. You still need the bull to win.' },
      { key: 'bull', label: 'Finishing the game', def: 'either', choices: [['either', 'Outer or inner bull'], ['inner', 'Bullseye only']] },
    ],
    init: (n, opt) => ({ opt, ps: Array.from({ length: n }, () => ({ pos: 0, darts: 0, hits: 0 })) }),
    tgt: pos => pos < 20 ? pos + 1 : 25,
    adv(tg, d, o) {
      if (tg === 25) { if (d.num !== 25) return 0; if (o.bull === 'inner' && d.mult !== 2) return 0; return 1; }
      if (d.num !== tg) return 0;
      if (o.zone === 'double' && d.mult !== 2) return 0;
      if (o.zone === 'triple' && d.mult !== 3) return 0;
      return o.advance === 'mult' ? d.mult : 1;
    },
    dart(st, cur, d) {
      const p = st.ps[cur], tg = atw.tgt(p.pos), a = atw.adv(tg, d, st.opt);
      p.darts++;
      if (a > 0) { p.hits++; p.pos = tg === 25 ? 21 : Math.min(20, p.pos + a); }
      return { good: a > 0 };
    },
    winner: st => { const i = st.ps.findIndex(p => p.pos >= 21); return i < 0 ? null : i; },
    aim: (st, cur) => { const t = atw.tgt(st.ps[cur].pos); return { small: 'Aim for', big: t === 25 ? 'Bull' : String(t) }; },
    target: (st, cur) => atw.tgt(st.ps[cur].pos),
    rule(o) {
      const b = [o.zone === 'any' ? 'Any part of the number' : o.zone === 'double' ? 'Doubles only' : 'Trebles only'];
      if (o.advance === 'mult') b.push('doubles and trebles jump ahead');
      return b.join(', ');
    },
    card(st, i) {
      const p = st.ps[i], done = p.pos >= 21, t = atw.tgt(p.pos);
      let pips = ''; for (let k = 0; k < 21; k++) pips += `<div class="pip ${k < p.pos ? 'done' : k === p.pos ? 'next' : ''}">${k < 20 ? k + 1 : 'B'}</div>`;
      return { line: `${done ? 'Finished' : 'Next ' + (t === 25 ? 'bull' : t)} · ${p.darts} ${p.darts === 1 ? 'dart' : 'darts'}`, html: `<div class="pips">${pips}</div>` };
    },
    quick(st, cur) {
      const tg = atw.tgt(st.ps[cur].pos), o = st.opt;
      if (tg === 25) return [{ num: 25, mult: 1, b: '25', s: 'Outer bull', ok: o.bull === 'either' }, { num: 25, mult: 2, b: 'Bull', s: 'Bullseye', ok: true }];
      return [['Single', 1], ['Double', 2], ['Treble', 3]].map(([nm, m]) => {
        const ok = atw.adv(tg, { num: tg, mult: m }, o) > 0;
        return { num: tg, mult: m, b: 'SDT'[m - 1] + tg, s: nm + (ok && o.advance === 'mult' && m > 1 ? ' +' + m : ''), ok };
      });
    },
    winLine: (st, i) => `${st.ps[i].darts} darts, ${st.ps[i].hits} hits`,
  };

  /* ---------------- X01 ---------------- */
  const FIN = ['D20', 'D16', 'D18', 'D12', 'D10', 'D8', 'D19', 'D17', 'D14', 'D15', 'D13', 'D11', 'D9', 'D6', 'D7', 'D5', 'D4', 'D3', 'D2', 'D1', 'Bull'];
  const SETUP = ['T20', 'T19', 'T18', 'T17', 'T16', 'T15', 'T14', 'T13', 'T12', 'T11', 'T10', 'Bull', '25', 'S20', 'S19', 'S18', 'S17', 'S16', 'S15', 'S14', 'S13', 'S12', 'S11', 'S10', 'S9', 'S8', 'S7', 'S6', 'S5', 'S4', 'S3', 'S2', 'S1',
    'T9', 'T8', 'T7', 'T6', 'T5', 'T4', 'T3', 'T2', 'T1', 'D20', 'D19', 'D18', 'D17', 'D16', 'D15', 'D14', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1'];
  const vOf = s => s === 'Bull' ? 50 : s === '25' ? 25 : ({ S: 1, D: 2, T: 3 }[s[0]]) * +s.slice(1);
  function checkout(rem, darts, dblOut) {
    if (rem <= 0 || darts <= 0) return null;
    const fin = dblOut ? FIN : SETUP.concat(['Bull']);
    for (let n = 1; n <= darts; n++) {
      if (n === 1) { const f = fin.find(x => vOf(x) === rem); if (f) return [f]; continue; }
      for (const f of fin) {
        const left = rem - vOf(f); if (left <= 0) continue;
        if (n === 2) { const a = SETUP.find(x => vOf(x) === left); if (a) return [a, f]; }
        else for (const a of SETUP) { const l2 = left - vOf(a); if (l2 <= 0) continue; const b = SETUP.find(x => vOf(x) === l2); if (b) return [a, b, f]; }
      }
    }
    return null;
  }
  const x01 = {
    id: 'x01', name: '501 / 301', min: 1,
    blurb: 'Count down from 501 or 301 to exactly zero. Classic rules finish on a double.',
    options: [
      { key: 'start', label: 'Starting score', def: '501', choices: [['301', '301'], ['501', '501'], ['701', '701']] },
      { key: 'out', label: 'Finish', def: 'double', choices: [['double', 'Double out'], ['straight', 'Any dart']] },
      { key: 'in', label: 'Start', def: 'straight', choices: [['straight', 'Straight in'], ['double', 'Double in']] },
    ],
    init: (n, opt) => ({ opt, ps: Array.from({ length: n }, () => ({ score: +opt.start, darts: 0, open: opt.in !== 'double', best: 0, turnStart: +opt.start })) }),
    dart(st, cur, d, turn) {
      const p = st.ps[cur], o = st.opt;
      if (turn.length === 1) p.turnStart = p.score;
      p.darts++;
      if (!p.open) { if (isDouble(d)) p.open = true; else return { good: false, note: 'Needs a double to start' }; }
      const rem = p.score - val(d), dbl = o.out === 'double';
      if (rem < 0 || (dbl && rem === 1) || (rem === 0 && dbl && !isDouble(d))) return { bust: true, note: 'Bust' };
      p.score = rem;
      return { good: val(d) > 0 };
    },
    bust(st, cur, n) { st.ps[cur].darts += n; },
    endTurn(st, cur) { const p = st.ps[cur]; p.best = Math.max(p.best, (p.turnStart || 0) - p.score); },
    winner: st => { const i = st.ps.findIndex(p => p.score === 0); return i < 0 ? null : i; },
    aim(st, cur, turnLen) {
      const p = st.ps[cur], co = p.open ? checkout(p.score, 3 - (turnLen || 0), st.opt.out === 'double') : null;
      return { small: p.open ? 'Remaining' : 'Double to start', big: String(p.score), sub: co ? 'Checkout: ' + co.join(' ') : '' };
    },
    target: () => null,
    rule: o => `${o.start}, ${o.out === 'double' ? 'double out' : 'any finish'}${o.in === 'double' ? ', double in' : ''}`,
    card(st, i) {
      const p = st.ps[i], scored = +st.opt.start - p.score, avg = p.darts ? (scored / p.darts * 3).toFixed(1) : '–';
      return { line: `${p.darts} darts · avg ${avg}${p.best ? ' · best ' + p.best : ''}`, html: `<div class="bigscore">${p.score}</div>` };
    },
    quick: () => [],
    winLine: (st, i) => { const p = st.ps[i]; return `${p.darts} darts, average ${(+st.opt.start / p.darts * 3).toFixed(1)}`; },
  };

  /* ---------------- Cricket ---------------- */
  const CR = [20, 19, 18, 17, 16, 15, 25];
  const cricket = {
    id: 'cricket', name: 'Cricket', min: 1,
    blurb: 'Close 15 to 20 and the bull with three marks each. Score on numbers your opponents have not closed.',
    options: [
      { key: 'mode', label: 'Scoring', def: 'standard', choices: [['standard', 'Standard (most points)'], ['cut', 'Cut-throat (fewest points)']], note: 'Cut-throat: your extra marks give points to the opponents who are still open.' },
    ],
    init: (n, opt) => ({ opt, ps: Array.from({ length: n }, () => ({ marks: Object.fromEntries(CR.map(k => [k, 0])), pts: 0, darts: 0, markTotal: 0 })) }),
    dart(st, cur, d) {
      const p = st.ps[cur]; p.darts++;
      if (!CR.includes(d.num)) return { good: false };
      const add = Math.min(d.mult, 3 - p.marks[d.num]), over = d.mult - add;
      p.marks[d.num] += add; p.markTotal += d.mult;
      let pts = 0;
      if (over > 0) {
        const open = st.ps.filter((q, j) => j !== cur && q.marks[d.num] < 3);
        if (open.length) {
          pts = over * d.num;
          if (st.opt.mode === 'cut') open.forEach(q => q.pts += pts); else p.pts += pts;
        }
      }
      return { good: add > 0 || pts > 0 };
    },
    closedAll: p => CR.every(k => p.marks[k] >= 3),
    winner(st) {
      const cut = st.opt.mode === 'cut';
      for (let i = 0; i < st.ps.length; i++) {
        const p = st.ps[i]; if (!cricket.closedAll(p)) continue;
        const others = st.ps.filter((q, j) => j !== i);
        if (others.every(q => cut ? p.pts <= q.pts : p.pts >= q.pts)) return i;
      }
      return null;
    },
    aim(st, cur) {
      const p = st.ps[cur], open = CR.filter(k => p.marks[k] < 3);
      return { small: st.opt.mode === 'cut' ? 'Points (low wins)' : 'Points', big: String(p.pts), sub: open.length ? 'Still open: ' + open.map(k => k === 25 ? 'Bull' : k).join(' ') : 'All closed' };
    },
    target: () => null,
    rule: o => o.mode === 'cut' ? 'Cut-throat cricket' : 'Standard cricket',
    card(st, i) {
      const p = st.ps[i], sym = m => ['', '/', '×', '⊗'][Math.min(3, m)];
      return { line: `${p.pts} points · ${p.darts} darts`, html: `<div class="marks">${CR.map(k => `<div class="mk ${p.marks[k] >= 3 ? 'closed' : ''}"><small>${k === 25 ? 'B' : k}</small><b>${sym(p.marks[k]) || '·'}</b></div>`).join('')}</div>` };
    },
    quick: () => [],
    winLine: (st, i) => { const p = st.ps[i]; return `${p.pts} points, ${(p.markTotal / p.darts * 3).toFixed(1)} marks per round`; },
  };

  /* ---------------- Killer ---------------- */
  const killer = {
    id: 'killer', name: 'Killer', min: 2,
    blurb: 'Everyone gets a number. Hit your own double to become a killer, then hit the others\u2019 doubles to take their lives. Last one standing wins.',
    options: [
      { key: 'lives', label: 'Lives', def: '3', choices: [['3', '3 lives'], ['5', '5 lives']] },
      { key: 'zone', label: 'Killing zone', def: 'double', choices: [['double', 'Doubles'], ['any', 'Whole number (treble takes 3)']] },
      { key: 'self', label: 'Hit your own number as a killer', def: 'lose', choices: [['lose', 'Lose a life'], ['safe', 'Nothing happens']] },
    ],
    // numbers are dealt at the start of each game and kept in opt.nums so the replay is the same
    deal(n, rnd) { const pool = SEG.slice(), out = []; for (let i = 0; i < n; i++) out.push(pool.splice(Math.floor((rnd || Math.random)() * pool.length), 1)[0]); return out; },
    init: (n, opt) => ({ opt, ps: Array.from({ length: n }, (_, i) => ({ num: (opt.nums || [])[i] || SEG[i], lives: +opt.lives, killer: false, darts: 0, kills: 0 })) }),
    hits(d, num, zone) { if (d.num !== num) return 0; if (zone === 'double') return d.mult === 2 ? 1 : 0; return d.mult; },
    dart(st, cur, d) {
      const p = st.ps[cur], o = st.opt; p.darts++;
      if (!p.killer) {
        if (killer.hits(d, p.num, o.zone)) { p.killer = true; return { good: true, note: 'Killer!' }; }
        return { good: false };
      }
      let good = false, note = '';
      st.ps.forEach((q, j) => {
        if (q.lives <= 0) return;
        const h = killer.hits(d, q.num, o.zone); if (!h) return;
        if (j === cur) { if (o.self === 'lose') { q.lives = Math.max(0, q.lives - h); note = 'Own number!'; } return; }
        q.lives = Math.max(0, q.lives - h); p.kills += h; good = true; if (q.lives === 0) note = 'Knocked out';
      });
      return { good, note };
    },
    out: (st, i) => st.ps[i].lives <= 0,
    winner(st) { const alive = st.ps.map((p, i) => p.lives > 0 ? i : -1).filter(i => i >= 0); return st.ps.length > 1 && alive.length === 1 ? alive[0] : null; },
    aim(st, cur) {
      const p = st.ps[cur], z = st.opt.zone === 'double' ? 'double ' : '';
      return p.killer ? { small: 'Killer: hit any', big: 'Kill', sub: st.ps.filter((q, j) => j !== cur && q.lives > 0).map(q => `${z}${q.num}`).join(' · ') }
        : { small: `Become a killer: hit ${z}`.trim(), big: String(p.num) };
    },
    target: (st, cur) => st.ps[cur].killer ? null : st.ps[cur].num,
    rule: o => `${o.lives} lives, ${o.zone === 'double' ? 'doubles kill' : 'any part kills'}`,
    card(st, i) {
      const p = st.ps[i];
      return { line: `Number ${p.num}${p.killer ? ' · KILLER' : ''}${p.lives <= 0 ? ' · out' : ''}`, html: `<div class="lives">${'♥'.repeat(p.lives)}<span>${'♥'.repeat(Math.max(0, +st.opt.lives - p.lives))}</span></div>` };
    },
    quick(st, cur) {
      const p = st.ps[cur];
      if (!p.killer) return st.opt.zone === 'double' ? [{ num: p.num, mult: 2, b: 'D' + p.num, s: 'Own double', ok: true }] : [1, 2, 3].map(m => ({ num: p.num, mult: m, b: 'SDT'[m - 1] + p.num, s: 'Own number', ok: true }));
      return st.ps.filter((q, j) => j !== cur && q.lives > 0).slice(0, 5).map(q => ({ num: q.num, mult: 2, b: 'D' + q.num, s: 'Hit', ok: true }));
    },
    winLine: (st, i) => `${st.ps[i].kills} lives taken in ${st.ps[i].darts} darts`,
  };

  /* ---------------- round games: Shanghai, Halve-it, Bob's 27 ----------------
     Each player plays a fixed list of rounds, one turn per round. The game ends when the
     last player finishes the last round (on Next player). */
  function roundWinner(st, total) {
    const live = st.ps.map((p, i) => ({ p, i })).filter(x => !x.p.dead);
    const finished = st.ps.every(p => p.dead || p.round >= total);
    if (!finished) return null;
    const pool = live.length ? live : st.ps.map((p, i) => ({ p, i }));
    return pool.reduce((a, b) => b.p.score > a.p.score ? b : a).i;
  }
  const tLabel = t => t === 'D' ? 'Any double' : t === 'T' ? 'Any treble' : t === 25 ? 'Bull' : String(t);

  const shanghai = {
    id: 'shanghai', name: 'Shanghai', min: 1,
    blurb: 'Round 1 aims at 1, round 2 at 2 and so on. Single, double and treble of the number in one turn is a Shanghai and wins at once.',
    options: [{ key: 'rounds', label: 'Rounds', def: '7', choices: [['7', '1 to 7'], ['10', '1 to 10'], ['20', '1 to 20']] }],
    init: (n, opt) => ({ opt, ps: Array.from({ length: n }, () => ({ score: 0, round: 0, darts: 0, shanghai: false, seen: [] })) }),
    dart(st, cur, d, turn) {
      const p = st.ps[cur], tg = p.round + 1; p.darts++;
      if (turn.length === 1) p.seen = [];
      if (d.num !== tg) return { good: false };
      p.score += d.num * d.mult; if (!p.seen.includes(d.mult)) p.seen.push(d.mult);
      if (p.seen.length === 3) { p.shanghai = true; return { good: true, note: 'Shanghai!' }; }
      return { good: true };
    },
    endTurn(st, cur) { st.ps[cur].round++; st.ps[cur].seen = []; },
    winner(st) { const s = st.ps.findIndex(p => p.shanghai); return s >= 0 ? s : roundWinner(st, +st.opt.rounds); },
    aim: (st, cur) => { const p = st.ps[cur]; return { small: `Round ${Math.min(p.round + 1, +st.opt.rounds)} of ${st.opt.rounds}: aim for`, big: String(Math.min(p.round + 1, +st.opt.rounds)), sub: `Score ${p.score}` }; },
    target: (st, cur) => Math.min(st.ps[cur].round + 1, 20),
    rule: o => `Rounds 1 to ${o.rounds}, Shanghai wins outright`,
    card: (st, i) => { const p = st.ps[i]; return { line: `Round ${Math.min(p.round + 1, +st.opt.rounds)} · ${p.darts} darts`, html: `<div class="bigscore">${p.score}</div>` }; },
    quick(st, cur) { const t = Math.min(st.ps[cur].round + 1, 20); return [1, 2, 3].map(m => ({ num: t, mult: m, b: 'SDT'[m - 1] + t, s: ['Single', 'Double', 'Treble'][m - 1], ok: true })); },
    winLine: (st, i) => st.ps[i].shanghai ? 'Shanghai!' : `${st.ps[i].score} points`,
  };

  const HALVE = [20, 16, 'D', 17, 'T', 18, 19, 25];
  const halveit = {
    id: 'halveit', name: 'Halve-it', min: 1,
    blurb: 'Eight rounds with a target each (20, 16, any double, 17, any treble, 18, 19, bull). Miss the target all turn and your score is halved.',
    options: [{ key: 'start', label: 'Starting score', def: '0', choices: [['0', '0'], ['40', '40']] }],
    init: (n, opt) => ({ opt, ps: Array.from({ length: n }, () => ({ score: +opt.start, round: 0, darts: 0, hit: false, halved: 0 })) }),
    ok(t, d) { if (d.num === 0) return false; if (t === 'D') return d.mult === 2; if (t === 'T') return d.mult === 3; return d.num === t; },
    dart(st, cur, d, turn) {
      const p = st.ps[cur], t = HALVE[p.round]; p.darts++;
      if (turn.length === 1) p.hit = false;
      if (t === undefined || !halveit.ok(t, d)) return { good: false };
      p.hit = true; p.score += val(d); return { good: true };
    },
    endTurn(st, cur) { const p = st.ps[cur]; if (p.round < HALVE.length && !p.hit) { p.score = Math.floor(p.score / 2); p.halved++; } p.hit = false; p.round++; },
    winner: st => roundWinner(st, HALVE.length),
    aim: (st, cur) => { const p = st.ps[cur], t = HALVE[Math.min(p.round, HALVE.length - 1)]; return { small: `Round ${Math.min(p.round + 1, HALVE.length)} of ${HALVE.length}: hit`, big: tLabel(t), sub: `Score ${p.score}${p.hit ? ' · safe this round' : ' · miss all three and it halves'}` }; },
    target: (st, cur) => { const t = HALVE[st.ps[cur].round]; return typeof t === 'number' ? t : null; },
    rule: () => 'Miss the target all turn and your score halves',
    card: (st, i) => { const p = st.ps[i]; return { line: `Round ${Math.min(p.round + 1, HALVE.length)} · halved ${p.halved}×`, html: `<div class="bigscore">${p.score}</div>` }; },
    quick(st, cur) {
      const t = HALVE[st.ps[cur].round];
      if (t === 25) return [{ num: 25, mult: 1, b: '25', s: 'Outer bull', ok: true }, { num: 25, mult: 2, b: 'Bull', s: 'Bullseye', ok: true }];
      if (typeof t === 'number') return [1, 2, 3].map(m => ({ num: t, mult: m, b: 'SDT'[m - 1] + t, s: ['Single', 'Double', 'Treble'][m - 1], ok: true }));
      return [];
    },
    winLine: (st, i) => `${st.ps[i].score} points`,
  };

  const BOB = Array.from({ length: 20 }, (_, i) => i + 1).concat([25]);
  const bobs = {
    id: 'bobs27', name: "Bob's 27", min: 1,
    blurb: 'Doubles practice. Start on 27. Three darts at each double from 1 to 20, then the bull. Each hit adds the double, a turn with no hit takes it off. Below zero and you are out.',
    options: [{ key: 'end', label: 'Last target', def: 'bull', choices: [['bull', 'Double 1 to 20, then bull'], ['20', 'Stop at double 20']] }],
    init: (n, opt) => ({ opt, ps: Array.from({ length: n }, () => ({ score: 27, round: 0, darts: 0, hits: 0, turnHits: 0, dead: false })) }),
    total: st => st.opt.end === '20' ? 20 : 21,
    dart(st, cur, d, turn) {
      const p = st.ps[cur], t = BOB[p.round]; p.darts++;
      if (turn.length === 1) p.turnHits = 0;
      if (d.num === t && d.mult === 2) { p.turnHits++; p.hits++; p.score += t === 25 ? 50 : 2 * t; return { good: true }; }
      return { good: false };
    },
    endTurn(st, cur) { const p = st.ps[cur], t = BOB[p.round]; if (!p.turnHits) { p.score -= t === 25 ? 50 : 2 * t; if (p.score < 0) p.dead = true; } p.turnHits = 0; p.round++; },
    out: (st, i) => st.ps[i].dead || st.ps[i].round >= bobs.total(st),
    winner: st => roundWinner(st, bobs.total(st)),
    aim: (st, cur) => { const p = st.ps[cur], t = BOB[Math.min(p.round, 20)]; return { small: 'Aim for', big: t === 25 ? 'Bull' : 'D' + t, sub: `Score ${p.score}` }; },
    target: (st, cur) => BOB[Math.min(st.ps[cur].round, 20)],
    rule: o => o.end === '20' ? 'Doubles 1 to 20' : 'Doubles 1 to 20, then bull',
    card: (st, i) => { const p = st.ps[i]; return { line: p.dead ? `Out at D${BOB[p.round - 1]}` : `${p.hits} doubles hit · ${p.darts} darts`, html: `<div class="bigscore">${p.score}</div>` }; },
    quick(st, cur) { const t = BOB[Math.min(st.ps[cur].round, 20)]; return [{ num: t, mult: 2, b: t === 25 ? 'Bull' : 'D' + t, s: 'Hit', ok: true }]; },
    winLine: (st, i) => `${st.ps[i].score} points, ${st.ps[i].hits} doubles`,
  };

  /* ---------------- practice: throw freely, check every dart the camera read ---------------- */
  const lbl = d => d.num === 0 ? 'Miss' : d.num === 25 ? (d.mult === 2 ? 'Bull' : '25') : 'SDT'[d.mult - 1] + d.num;
  const practice = {
    id: 'practice', name: 'Practice', min: 1,
    blurb: 'Throw freely. Every dart is listed so you can check what the camera read and correct it with two taps.',
    options: [],
    init: n => ({ ps: Array.from({ length: n }, () => ({ darts: 0, score: 0, last: null })) }),
    dart(st, cur, d) { const p = st.ps[cur]; p.darts++; p.score += val(d); p.last = d; return { good: d.num > 0 }; },
    winner: () => null,
    aim: (st, cur) => { const p = st.ps[cur]; return { small: p.last ? 'Last dart' : 'Throw when ready', big: p.last ? lbl(p.last) : '–', sub: `${p.darts} darts · ${p.score} points` }; },
    target: () => null,
    rule: () => 'Free throwing: check and correct each dart below',
    card: (st, i) => { const p = st.ps[i]; return { line: `${p.darts} darts`, html: `<div class="bigscore">${p.score}</div>` }; },
    quick: () => [],
    winLine: (st, i) => `${st.ps[i].darts} darts`,
  };

  const GAMES = { practice, atw, x01, cricket, killer, shanghai, halveit, bobs27: bobs };
  const ORDER = ['practice', 'atw', 'x01', 'cricket', 'killer', 'shanghai', 'halveit', 'bobs27'];
  function defaults(id) { const o = {}; GAMES[id].options.forEach(x => o[x.key] = x.def); return o; }

  function replay(id, n, opt, log) {
    const G = GAMES[id];
    let st = G.init(n, opt), cur = 0, turn = [], closed = false, snap = clone(st), winner = null, winnerIdx = null, turns = 0;
    const nextCur = () => { for (let k = 1; k <= n; k++) { const c = (cur + k) % n; if (!G.out || !G.out(st, c)) return c; } return cur; };
    for (let i = 0; i < log.length; i++) {
      const ev = log[i];
      if (winner !== null) break;
      if (ev.t === 'n') {
        if (G.endTurn) G.endTurn(st, cur, turn);
        const w = G.winner(st); if (w !== null && w !== undefined) { winner = w; winnerIdx = i; break; } // round games end on Next
        cur = nextCur(); turn = []; closed = false; snap = clone(st); turns++; continue;
      }
      if (closed || turn.length >= 3) continue;
      const t = { d: ev.d, good: false, note: '', player: cur, bust: false };
      turn.push(t);
      const res = G.dart(st, cur, ev.d, turn) || {};
      t.good = !!res.good; t.note = res.note || ''; t.bust = !!res.bust;
      if (res.bust) { st = clone(snap); if (G.bust) G.bust(st, cur, turn.length); closed = true; }
      const w = G.winner(st);
      if (w !== null && w !== undefined) { winner = w; winnerIdx = i; if (G.endTurn) G.endTurn(st, cur, turn); }
    }
    return { st, cur, turn, closed, winner, winnerIdx, turns, round: Math.floor(turns / n) + 1 };
  }

  const api = { GAMES, ORDER, defaults, replay, checkout, val, lab, SEG };
  if (typeof module !== 'undefined') module.exports = api; else root.DartsGames = api;
})(typeof window !== 'undefined' ? window : globalThis);
