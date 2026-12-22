// node web/test_cloud.js
const { createCloud, shotRow } = require('./cloud.js');
const assert = require('assert');

function memStore() {
  let id = 0; const m = new Map();
  return {
    add: async it => { it.id = ++id; m.set(it.id, JSON.parse(JSON.stringify(Object.assign({}, it, { files: it.files.map(f => ({ path: f.path })) })))); m.get(it.id).files = it.files; },
    put: async it => { m.set(it.id, it); },
    remove: async i => { m.delete(i); },
    count: async () => m.size,
    first: async () => { const k = Math.min(...m.keys()); return isFinite(k) ? m.get(k) : null; },
  };
}
const ok = (status = 201) => ({ ok: status < 300, status, text: async () => '' });
const tick = () => new Promise(r => setTimeout(r, 5));

(async () => {
  // sends images, then the row; empties the outbox
  {
    const calls = [], store = memStore();
    const c = createCloud({ store, device: 'dev1', cfg: { url: 'https://x.supabase.co', key: 'k' }, fetchFn: async (u, o) => { calls.push([u, o]); return ok(); } });
    await c.queue('shot', { session: 'S1', n: 3, final: { label: 'T20' } }, [{ path: 'S1/0003_after.jpg', blob: 'B' }]);
    await tick();
    assert.strictEqual(calls.length, 2);
    assert.ok(calls[0][0].endsWith('/storage/v1/object/shots/S1/0003_after.jpg'));
    assert.ok(calls[1][0].endsWith('/rest/v1/events'));
    const body = JSON.parse(calls[1][1].body);
    assert.strictEqual(body.kind, 'shot'); assert.strictEqual(body.session, 'S1'); assert.strictEqual(body.n, 3); assert.strictEqual(body.device, 'dev1');
    assert.strictEqual(calls[1][1].headers.apikey, 'k');
    assert.strictEqual(await store.count(), 0);
  }
  // offline: stays queued in order, goes out later
  {
    const store = memStore(); let online = false; const sent = [];
    const c = createCloud({ store, device: 'd', cfg: { url: 'u', key: 'k' }, fetchFn: async (u, o) => { if (!online) throw new Error('offline'); sent.push(JSON.parse(o.body).n); return ok(); } });
    for (const n of [1, 2, 3]) await c.queue('shot', { session: 'S', n }, []);
    await tick(); assert.strictEqual(await store.count(), 3);
    online = true; await c.flush(); assert.deepStrictEqual(sent, [1, 2, 3]); assert.strictEqual(await store.count(), 0);
  }
  // not set up: nothing is sent, everything waits
  {
    const store = memStore(); let n = 0;
    const c = createCloud({ store, device: 'd', cfg: { url: '', key: '' }, fetchFn: async () => { n++; return ok(); } });
    await c.queue('game', { winner: 'A' }); await tick();
    assert.strictEqual(n, 0); assert.strictEqual(await store.count(), 1); assert.strictEqual((await c.status()).enabled, false);
  }
  // a rejected row (400) is dropped after 3 tries so it cannot block the queue; an already-uploaded image (409) is fine
  {
    const store = memStore(); let tries = 0;
    const c = createCloud({ store, device: 'd', cfg: { url: 'u', key: 'k' }, fetchFn: async (u) => u.includes('/storage/') ? ok(409) : (tries++, ok(400)) });
    await c.queue('shot', { session: 'S', n: 1 }, [{ path: 'a.jpg', blob: 'x' }]); await tick();
    await c.flush(); await c.flush();
    assert.strictEqual(tries, 3); assert.strictEqual(await store.count(), 0);
  }
  // shotRow removes the image blobs
  {
    const r = shotRow({ n: 1, before: { b: 1 }, after: { a: 1 }, final: { label: 'S1' } });
    assert.ok(!('before' in r) && !('after' in r) && r.hasImages === true && r.final.label === 'S1');
  }
  console.log('Cloud upload: all passed');
})().catch(e => { console.error(e); process.exit(1); });
