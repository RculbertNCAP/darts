/* ============================================================
   Developer test run, V1 (roadmap: "Developer test run").
   About 173 darts in blocks. Shows the target ("Throw at T20"); every dart gets a
   one-tap Correct or a Fix, so the session is fully labelled and the report shows
   true accuracy, not just the error list.
   While active it stands in for the game: camera.js submits darts here through the
   same interface as window.DartsGame (submit, next, replace, state, onChange).
   ============================================================ */
(function (root) {
  'use strict';
  const L = d => d.num === 0 ? 'Miss' : d.num === 25 ? (d.mult === 2 ? 'Bull' : '25') : 'SDT'[d.mult - 1] + d.num;
  const T = (num, mult, label, aim) => ({ num, mult, label: label || L({ num, mult }), aim: aim || null });

  function buildTargets() {
    const out = [], add = (block, t, n) => { for (let i = 0; i < (n || 1); i++) out.push(Object.assign({ block }, t)); };
    for (let n = 1; n <= 20; n++) add('Singles sweep', T(n, 1, 'S' + n, 'the single area of ' + n), 3);
    for (let n = 1; n <= 20; n++) add('Doubles sweep', T(n, 2));
    add('Trebles', T(20, 3), 15); add('Trebles', T(19, 3), 9); add('Trebles', T(18, 3), 9);
    add('Bull', T(25, 2, 'Bull', 'the bull'), 15);
    [20, 19, 1, 5].forEach(n => add('Tight groups', T(n, 1, 'S' + n, 'one tight group in single ' + n), 3));
    add('Wire shots', T(20, 1, '20|1 wire', 'the wire between 20 and 1'), 6);
    add('Wire shots', T(20, 1, '5|20 wire', 'the wire between 5 and 20'), 6);
    ['T20', 'S5', 'D16', 'S19', 'T19', 'Bull', 'S1', 'D20', 'S12', 'T18', 'S9', 'D8', 'S14', 'S11', 'S6'].forEach(s => {
      const m = s === 'Bull' ? [25, 2] : [+s.slice(1), ' SDT'.indexOf(s[0])];
      add('Dim light', T(m[0], m[1], s));
    });
    add('Bounce-outs and falls', T(0, 0, 'Bounce-out', 'a soft throw that bounces out or falls'), 6);
    return out;
  }
  const BLOCK_NOTE = {
    'Singles sweep': 'Three darts at the single area of each number, 1 to 20.',
    'Doubles sweep': 'One dart at each double, 1 to 20.',
    'Trebles': 'T20 fifteen times, then T19 and T18 nine times each.',
    'Bull': 'Fifteen darts at the bull.',
    'Tight groups': 'Three darts close together in one segment, four times. Checks hidden darts.',
    'Wire shots': 'Aim right at the wires beside 20. Checks near-wire darts.',
    'Dim light': 'Lower the room lights now, then throw this mixed set.',
    'Bounce-outs and falls': 'Lights back up. Throw softly so darts bounce out or fall. Nothing should score.',
  };

  /* ---------------- state ---------------- */
  const KEY = 'darts-test-run';
  let R = null; // run: {id, targets, cursor, recs, turns, onBoard, started}
  const listeners = [];
  const emit = (t, i, d) => listeners.forEach(f => { try { f(t, i, d); } catch (e) { console.warn(e); } });
  function save() { try { localStorage.setItem(KEY, JSON.stringify(R)); } catch (e) { } }
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function fresh() { return { id: 'test-' + Date.now(), targets: buildTargets(), cursor: 0, recs: [], turns: 0, onBoard: 0, started: new Date().toISOString() }; }
  const cur = () => R && R.targets[R.cursor] || null;

  function record(detected, status, flagged) {
    const t = cur();
    if (!t) return -1;
    const i = R.recs.length;
    R.recs.push({ i, ti: R.cursor, block: t.block, target: t.label, detected: detected ? { num: detected.num, mult: detected.mult } : null,
      final: status === 'pending' ? null : (detected ? { num: detected.num, mult: detected.mult } : null), status, flagged: !!flagged, t: Date.now() });
    R.cursor++; R.onBoard++;
    save(); render();
    return i;
  }

  /* sink interface for camera.js */
  const api = {
    active: false,
    submit(d) { if (!api.active) return -1; return record(d, 'pending', d.flagged); },
    next() { if (!R) return; R.turns++; R.onBoard = 0; save(); render(); },
    replace(i, d) { const r = R && R.recs[i]; if (!r) return; setFinal(r, d); },
    state() {
      const t = cur();
      return { screen: 'game', gameId: R ? R.id : 'test', turns: R ? R.turns : 0, turnLen: R ? R.onBoard : 0, winner: t ? null : 0, cur: 0,
        name: 'Test', noFill: true, test: t ? { block: t.block, target: t.label, ti: R.cursor } : null };
    },
    onChange(f) { listeners.push(f); },
    open, close, report, buildTargets,
    _run: () => R,
  };
  function setFinal(r, d) {
    r.final = d ? { num: d.num, mult: d.mult } : null;
    r.status = r.detected && d && r.detected.num === d.num && r.detected.mult === d.mult ? 'ok' : 'fixed';
    emit('fix', r.i, r.final || { num: 0, mult: 0 });
    save(); render();
  }
  function confirm(r) { r.final = r.detected; r.status = 'ok'; emit('confirm', r.i, r.detected); save(); render(); }

  /* ---------------- report ---------------- */
  function report(run) {
    const x = run || R; if (!x) return null;
    const blocks = {}, all = { darts: 0, correct: 0, missed: 0, phantom: 0, flagged: 0, silent: 0, pending: 0 };
    const B = n => blocks[n] || (blocks[n] = { darts: 0, correct: 0, missed: 0, phantom: 0, flagged: 0, silent: 0, pending: 0 });
    x.recs.forEach(r => {
      const b = B(r.block);
      const inc = k => { b[k]++; all[k]++; };
      if (r.status === 'pending') { inc('pending'); return; }
      if (r.status === 'phantom') { inc('phantom'); return; }
      inc('darts');
      if (!r.detected) { if (r.final && r.final.num !== 0) inc('missed'); else inc('correct'); return; } // a bounce-out nobody scored is right
      const ok = r.final && r.detected.num === r.final.num && r.detected.mult === r.final.mult;
      if (ok) inc('correct');
      if (r.flagged) inc('flagged');
      if (!ok && !r.flagged) inc('silent');
    });
    const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : null;
    const rows = Object.entries(blocks).map(([name, b]) => Object.assign({ block: name, accuracy: pct(b.correct, b.darts) }, b));
    return { id: x.id, started: x.started, total: Object.assign({ accuracy: pct(all.correct, all.darts), flagRate: pct(all.flagged, all.darts), silentErrorRate: pct(all.silent, all.darts) }, all), blocks: rows, done: x.cursor >= x.targets.length };
  }

  /* ---------------- UI ---------------- */
  const css = `
  #test{position:fixed;inset:0;z-index:15;background:var(--bg,#12161c);overflow:auto;display:none}
  #test.on{display:block}
  #test .wrap{max-width:760px;margin:0 auto;padding:max(12px,env(safe-area-inset-top)) 16px max(24px,env(safe-area-inset-bottom))}
  #test .bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 0 10px}
  #test .bar .grow{flex:1;font:800 18px var(--display);letter-spacing:.08em;text-transform:uppercase;color:var(--mute)}
  #test .tgt{background:var(--panel);border:1px solid var(--line);border-left:8px solid var(--accent);border-radius:14px;padding:14px 16px}
  #test .tgt small{font:700 13px var(--body);letter-spacing:.12em;text-transform:uppercase;color:var(--mute)}
  #test .tgt .num{font:900 clamp(72px,22vw,140px)/.9 var(--display)}
  #test .tgt p{margin:6px 0 0;color:var(--mute)}
  #test .prog{height:8px;border-radius:4px;background:var(--panel2);margin-top:10px;overflow:hidden}
  #test .prog i{display:block;height:100%;background:var(--accent)}
  #test .note{margin-top:10px;padding:10px 12px;border:1px solid #f0b429;background:rgba(240,180,41,.12);border-radius:10px}
  #test .recs{display:grid;gap:8px;margin-top:12px}
  #test .rec{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
  #test .rec.pending{border-color:var(--accent)}
  #test .rec b{font:800 22px var(--display)}
  #test .rec span{color:var(--mute);font-size:13px;display:block}
  #test .rec .acts{display:flex;gap:6px}
  #test .rec .acts .btn{min-height:52px;min-width:84px}
  #test .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  #test .row .btn{flex:1 1 140px}
  #test table{width:100%;border-collapse:collapse;margin-top:10px;font-variant-numeric:tabular-nums}
  #test th,#test td{text-align:right;padding:6px 4px;border-bottom:1px solid var(--line)}
  #test th:first-child,#test td:first-child{text-align:left}
  #test th{color:var(--mute);font-weight:600;font-size:13px}
  #test .pad{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-top:8px}
  #test .pad .btn{min-height:50px;font:800 22px var(--display);padding:0}
  #test .pad .btn[aria-pressed="true"]{background:var(--ink);color:#12161c}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const el = document.createElement('div'); el.id = 'test'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Developer test run');
  document.body.appendChild(el);
  let ui = { fix: null, padNum: null, view: 'run', manual: null }; // fix: record index being fixed; manual: 'missed'|'manual'

  function open() {
    R = load() || fresh(); api.active = true; ui = { fix: null, padNum: null, view: 'run', manual: null };
    el.classList.add('on'); save(); render();
  }
  function close() { api.active = false; el.classList.remove('on'); }

  function padHtml(title, preset) {
    let h = `<div class="note"><b>${title}</b><div class="pad">`;
    for (let n = 1; n <= 20; n++) h += `<button class="btn" data-t="padnum" data-n="${n}" aria-pressed="${ui.padNum === n}">${n}</button>`;
    h += `<button class="btn" data-t="padnum" data-n="25" aria-pressed="${ui.padNum === 25}">Bull</button></div>`;
    if (ui.padNum === 25) h += `<div class="row"><button class="btn" data-t="padring" data-m="1">25</button><button class="btn" data-t="padring" data-m="2">Bull (50)</button></div>`;
    else if (ui.padNum) h += `<div class="row">${[1, 2, 3].map(m => `<button class="btn" data-t="padring" data-m="${m}">${'SDT'[m - 1]}${ui.padNum}</button>`).join('')}</div>`;
    h += `<div class="row"><button class="btn" data-t="padmiss">Miss</button>${ui.fix !== null ? '<button class="btn" data-t="phantom">Not a dart</button>' : ''}<button class="btn ghost" data-t="padcancel">Cancel</button></div></div>`;
    return h;
  }
  function render() {
    if (!el.classList.contains('on') || !R) return;
    const t = cur(), n = R.targets.length, esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let h = `<div class="wrap"><div class="bar"><div class="grow">Test run · ${Math.min(R.cursor + 1, n)} of ${n}</div>
      <button class="btn small" data-t="cam">Camera</button><button class="btn small" data-t="${ui.view === 'report' ? 'run' : 'report'}">${ui.view === 'report' ? 'Back' : 'Report'}</button><button class="btn small ghost" data-t="close">Exit</button></div>`;
    if (ui.view === 'report') {
      const rp = report();
      h += `<h2 style="font-size:28px">Report</h2><p style="color:var(--mute)">${rp.total.darts} darts scored. Accuracy ${rp.total.accuracy ?? '–'}%, flagged ${rp.total.flagRate ?? '–'}%, silent errors ${rp.total.silentErrorRate ?? '–'}%. ${rp.total.missed} missed by the camera, ${rp.total.phantom} phantom.${rp.total.pending ? ` ${rp.total.pending} still to confirm.` : ''}</p>
        <table><tr><th>Block</th><th>Darts</th><th>Right</th><th>%</th><th>Missed</th><th>Phantom</th><th>Silent</th></tr>
        ${rp.blocks.map(b => `<tr><td>${esc(b.block)}</td><td>${b.darts}</td><td>${b.correct}</td><td>${b.accuracy ?? '–'}</td><td>${b.missed}</td><td>${b.phantom}</td><td>${b.silent}</td></tr>`).join('')}</table>
        <div class="row"><button class="btn primary" data-t="export">Export session for Claude</button><button class="btn ghost" data-t="restart">${rp.done ? 'New test run' : 'Restart test run'}</button></div></div>`;
      el.innerHTML = h; return;
    }
    if (t) {
      const first = R.cursor === 0 || R.targets[R.cursor - 1].block !== t.block;
      h += `<div class="tgt"><small>${esc(t.block)}</small><div><small>Throw at</small></div><div class="num">${esc(t.label)}</div>${t.aim ? `<p>Aim for ${esc(t.aim)}.</p>` : ''}
        <div class="prog"><i style="width:${(R.cursor / n * 100).toFixed(1)}%"></i></div></div>`;
      if (first) h += `<div class="note">${esc(BLOCK_NOTE[t.block] || '')}</div>`;
      if (R.onBoard >= 3 || (R.onBoard > 0 && (first && R.cursor > 0))) h += `<div class="note"><b>Pull the darts out.</b> The camera moves on when the board is clear.</div>`;
    } else h += `<div class="tgt"><small>Done</small><div class="num">All ${n}</div><p>Confirm any open darts, then open the report and export the session.</p></div>`;
    if (ui.fix !== null || ui.manual) {
      const r = ui.fix !== null ? R.recs[ui.fix] : null;
      h += padHtml(r ? `Fix dart (target ${esc(r.target)}, camera said ${r.detected ? L(r.detected) : 'nothing'})` : (ui.manual === 'missed' ? 'The camera missed a dart. Where did it land?' : 'Enter the dart by hand'));
    }
    const open = R.recs.filter(r => r.status === 'pending');
    const recent = R.recs.slice(-6).reverse().filter(r => r.status !== 'pending');
    h += `<div class="recs">${open.map(r => `<div class="rec pending"><div><b>${r.detected ? L(r.detected) : '–'}</b><span>Target ${esc(r.target)}${r.flagged ? ' · near a wire' : ''}</span></div>
      <div class="acts"><button class="btn primary" data-t="ok" data-i="${r.i}">Correct</button><button class="btn" data-t="fix" data-i="${r.i}">Fix</button></div></div>`).join('')}</div>`;
    h += `<div class="row">${t && t.num === 0 ? '<button class="btn" data-t="nothing">Nothing scored (right)</button>' : ''}<button class="btn" data-t="missed">Camera missed a dart</button><button class="btn" data-t="pulled">Darts pulled</button><button class="btn ghost" data-t="skip">Skip target</button></div>`;
    if (recent.length) h += `<p style="color:var(--mute);font-size:13px;margin-top:12px">Recent: ${recent.map(r => `${esc(r.target)} → ${r.status === 'phantom' ? 'not a dart' : (r.final ? L(r.final) : 'Miss')}${r.status === 'fixed' || r.status === 'missed' ? ' (fixed)' : ''}`).join(' · ')}</p>`;
    el.innerHTML = h + '</div>';
  }
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-t]'); if (!b || !R) return;
    const a = b.dataset.t, r = b.dataset.i !== undefined ? R.recs[+b.dataset.i] : null;
    switch (a) {
      case 'close': close(); return;
      case 'cam': window.DartsCamera && window.DartsCamera.open(); return;
      case 'report': ui.view = 'report'; break;
      case 'run': ui.view = 'run'; break;
      case 'export': window.DartsCamera && window.DartsCamera.exportSession(report()); return;
      case 'restart': if (b.dataset.armed) { R = fresh(); ui.view = 'run'; save(); } else { b.dataset.armed = 1; b.textContent = 'Tap again to restart'; return; } break;
      case 'ok': confirm(r); return;
      case 'fix': ui.fix = r.i; ui.manual = null; ui.padNum = r.detected && r.detected.num || null; break;
      case 'missed': ui.manual = 'missed'; ui.fix = null; ui.padNum = cur() && cur().num || null; break;
      case 'nothing': { const i = record(null, 'ok'); R.recs[i].final = { num: 0, mult: 0 }; save(); break; }
      case 'pulled': api.next(); return;
      case 'skip': if (cur()) { R.recs.push({ i: R.recs.length, ti: R.cursor, block: cur().block, target: cur().label, detected: null, final: null, status: 'skipped', t: Date.now() }); R.cursor++; save(); } break;
      case 'padnum': ui.padNum = +b.dataset.n; break;
      case 'padcancel': ui.fix = null; ui.manual = null; ui.padNum = null; break;
      case 'padring': case 'padmiss': case 'phantom': {
        const d = a === 'padring' ? { num: ui.padNum, mult: +b.dataset.m } : { num: 0, mult: 0 };
        if (ui.fix !== null) {
          const fr = R.recs[ui.fix];
          if (a === 'phantom') {
            fr.status = 'phantom'; fr.final = null; emit('remove', fr.i);
            R.targets.splice(R.cursor, 0, Object.assign({}, R.targets[fr.ti])); // throw that target again
            R.onBoard = Math.max(0, R.onBoard - 1);
          } else setFinal(fr, d);
        } else if (ui.manual) {
          const i = record(null, ui.manual === 'missed' ? 'missed' : 'manual'); R.recs[i].final = d.num ? d : { num: 0, mult: 0 };
        }
        ui.fix = null; ui.manual = null; ui.padNum = null; save();
        break;
      }
    }
    render();
  });
  root.DartsTest = api;
})(window);
