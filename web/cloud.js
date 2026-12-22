/* Automatic upload of darts, corrections and game results to a personal Supabase project.
   Everything goes into an outbox on the phone first (IndexedDB 'darts-cloud'), then is sent when
   there is a connection, oldest first, with retries. Nothing to tap: the camera and the game call
   DartsCloud.queue(...) themselves.

   The database only accepts new rows (insert-only security rules, no reading back with this key),
   so the key below can sit in this public file: it lets the app add data, not see it.
   Setup: training/cloud_setup.sql. Fill in URL and KEY after the project exists. */
(function (root) {
  const CLOUD = { url: '', key: '' }; // e.g. https://abcd.supabase.co and the project's publishable (anon) key

  const MAX_TRIES = 8;

  // Pure core: works with any store/fetch, so it can be tested in node.
  function createCloud(opt) {
    const { store, fetchFn, cfg, now = () => Date.now(), device } = opt;
    let busy = false, lastErr = null, sent = 0;
    const enabled = () => !!(cfg.url && cfg.key);
    const hdr = extra => Object.assign({ apikey: cfg.key, Authorization: 'Bearer ' + cfg.key }, extra || {});

    async function queue(kind, data, files) {
      const item = { kind, t: now(), device, session: data && data.session || null, n: data && data.n != null ? data.n : null, data, files: files || [], tries: 0 };
      await store.add(item);
      flush();
    }
    async function sendOne(it) {
      for (const f of it.files) { // images first, so a row never points at a missing file
        const r = await fetchFn(`${cfg.url}/storage/v1/object/shots/${f.path}`, { method: 'POST', headers: hdr({ 'Content-Type': f.type || 'image/jpeg', 'x-upsert': 'false' }), body: f.blob });
        if (!r.ok && r.status !== 409 && !(r.status === 400 && /exists|Duplicate/i.test(await r.text().catch(() => '')))) throw Object.assign(new Error('upload ' + r.status), { status: r.status });
      }
      const body = { device: it.device, kind: it.kind, session: it.session, n: it.n, client_t: new Date(it.t).toISOString(), data: it.data };
      const r = await fetchFn(`${cfg.url}/rest/v1/events`, { method: 'POST', headers: hdr({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: JSON.stringify(body) });
      if (!r.ok) throw Object.assign(new Error('insert ' + r.status), { status: r.status });
    }
    async function flush() {
      if (busy || !enabled()) return;
      busy = true;
      try {
        for (;;) {
          const it = await store.first(); if (!it) break;
          try { await sendOne(it); await store.remove(it.id); sent++; lastErr = null; }
          catch (e) {
            lastErr = e.message;
            it.tries++;
            // bad data (4xx other than rate limits) is dropped after a few tries so it cannot block the queue
            if (e.status && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429 && it.tries >= 3 || it.tries >= MAX_TRIES) await store.remove(it.id);
            else await store.put(it);
            break; // offline or server trouble: try again later
          }
        }
      } finally { busy = false; }
    }
    async function status() { return { enabled: enabled(), waiting: await store.count(), sent, lastErr }; }
    return { queue, flush, status, enabled };
  }

  // Strip what should not be uploaded as JSON (image blobs go as files)
  function shotRow(s) {
    const o = Object.assign({}, s); delete o.before; delete o.after;
    o.hasImages = !!(s.after || s.before); return o;
  }

  if (typeof module !== 'undefined') { module.exports = { createCloud, shotRow, CLOUD }; return; }

  // Browser: IndexedDB outbox
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('darts-cloud', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('outbox', mode); const q = fn(t.objectStore('outbox')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
  const store = {
    add: it => tx('readwrite', s => s.add(it)),
    put: it => tx('readwrite', s => s.put(it)),
    remove: id => tx('readwrite', s => s.delete(id)),
    count: () => tx('readonly', s => s.count()),
    first: async () => { const d = await db(); return new Promise(res => { const c = d.transaction('outbox').objectStore('outbox').openCursor(); c.onsuccess = () => res(c.result ? c.result.value : null); c.onerror = () => res(null); }); },
  };
  let device = localStorage.getItem('darts-device');
  if (!device) { device = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)); try { localStorage.setItem('darts-device', device); } catch (e) { } }
  const cloud = createCloud({ store, fetchFn: (u, o) => fetch(u, o), cfg: CLOUD, device });
  const files = (shot) => {
    const out = [], p = `${shot.session}/${String(shot.n).padStart(4, '0')}`;
    if (shot.after) out.push({ path: p + '_after.jpg', blob: shot.after });
    if (shot.before) out.push({ path: p + '_before.jpg', blob: shot.before });
    return out;
  };
  root.DartsCloud = {
    queue: (kind, data, f) => cloud.queue(kind, data, f).catch(e => console.warn('cloud queue', e)),
    shot: (s, withImages) => cloud.queue('shot', shotRow(s), withImages ? files(s) : []).catch(e => console.warn('cloud queue', e)),
    flush: () => cloud.flush(), status: () => cloud.status(), enabled: cloud.enabled,
  };
  addEventListener('online', () => cloud.flush());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') cloud.flush(); });
  setInterval(() => cloud.flush(), 30000);
})(typeof window !== 'undefined' ? window : globalThis);
