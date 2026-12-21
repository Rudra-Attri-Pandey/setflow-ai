'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const spkiPem = publicKey.export({ type: 'spki', format: 'pem' });
function makeToken(sub) {
  const now = Math.floor(Date.now() / 1000);
  const enc = v => Buffer.from(JSON.stringify(v)).toString('base64url');
  const inp = enc({ alg: 'RS256', kid: 'k-03r3' }) + '.' + enc({
    iss: 'https://securetoken.google.com/void-reformer-auth',
    aud: 'void-reformer-auth',
    sub, iat: now - 5, exp: now + 3600, auth_time: now - 5,
    email_verified: true, firebase: { sign_in_provider: 'google.com' }
  });
  return inp + '.' + crypto.sign('RSA-SHA256', Buffer.from(inp), privateKey).toString('base64url');
}

process.env.APP_AUTH_MODE = 'firebase';
process.env.APP_AUTH_ORIGIN = 'https://preview.example.com';
process.env.FIREBASE_WEB_API_KEY = 'synthetic_public_firebase_key_000';
process.env.FIREBASE_WEB_APP_ID = '1:12345:web:abcdef';
process.env.SUPABASE_URL = 'https://mock.supabase.local';
process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_synthetic_test_key_000';

test('signed RS256 two-account E2E covers leads, config, webhooks, deletion, and logout', async (t) => {
  const store = {};
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:')) return realFetch(url, opts);
    if (u === 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com') {
      return Response.json({ 'k-03r3': spkiPem }, { headers: { 'cache-control': 'max-age=3600' } });
    }
    if (u.includes('mock.supabase.local/rest/v1/')) {
      const parsed = new URL(u);
      const table = parsed.pathname.split('/').pop();
      const method = (opts.method || 'GET').toUpperCase();
      const body = opts.body ? JSON.parse(opts.body) : undefined;
      if (!store[table]) store[table] = [];
      const match = row => {
        for (const [k, v] of parsed.searchParams.entries()) {
          if (k === 'order' || k === 'limit') continue;
          if (v.startsWith('eq.') && String(row[k]) !== v.slice(3)) return false;
        }
        return true;
      };
      if (method === 'GET') return Response.json(store[table].filter(match));
      if (method === 'POST') {
        const row = { id: 'row-' + (store[table].length + 1), created_at: new Date().toISOString(), status: 'unqualified', ...body };
        store[table].push(row);
        return Response.json([row], { status: 201 });
      }
      if (method === 'PATCH') {
        const matched = store[table].filter(match);
        matched.forEach(r => Object.assign(r, body));
        return Response.json(matched);
      }
      if (method === 'DELETE') {
        const matched = store[table].filter(match);
        store[table] = store[table].filter(r => !match(r));
        return Response.json(matched);
      }
    }
    throw new Error('Unexpected fetch URL: ' + u);
  });

  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const exchange = async (sub) => {
      const r = await realFetch(base + '/auth/firebase/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://preview.example.com' },
        body: JSON.stringify({ token: makeToken(sub) })
      });
      assert.equal(r.status, 200);
      return (r.headers.get('set-cookie') || '').split(';')[0];
    };
    const ckA = await exchange('uid-alice');
    const ckB = await exchange('uid-bob');
    const hA = { Cookie: ckA, Origin: 'https://preview.example.com', 'Content-Type': 'application/json' };
    const hB = { Cookie: ckB, Origin: 'https://preview.example.com', 'Content-Type': 'application/json' };

    const aId = (await (await realFetch(base + '/api/leads', { method: 'POST', headers: hA, body: JSON.stringify({ name: 'A', email: 'a@x.com' }) })).json()).leadId;
    const bId = (await (await realFetch(base + '/api/leads', { method: 'POST', headers: hB, body: JSON.stringify({ name: 'B', email: 'b@x.com' }) })).json()).leadId;

    assert.equal((await realFetch(base + '/api/leads/' + bId, { headers: { Cookie: ckA } })).status, 404);
    assert.equal((await realFetch(base + '/api/leads/' + bId, { method: 'DELETE', headers: hA })).status, 404);

    await realFetch(base + '/api/config', { method: 'PUT', headers: hA, body: JSON.stringify({ key: 'company_name', value: 'AliceCo' }) });
    await realFetch(base + '/api/config', { method: 'PUT', headers: hB, body: JSON.stringify({ key: 'company_name', value: 'BobCo' }) });
    await realFetch(base + '/api/config', { method: 'PUT', headers: hA, body: JSON.stringify({ key: 'company_name', value: 'AliceCo2' }) });
    assert.equal((await (await realFetch(base + '/api/config', { headers: { Cookie: ckA } })).json()).company_name, 'AliceCo2');
    assert.equal((await (await realFetch(base + '/api/config', { headers: { Cookie: ckB } })).json()).company_name, 'BobCo');

    store.setflow_webhook_events_firebase_accounts = [
      { id: 'w1', owner_id: 'uid-alice', event_type: 'booking.a', received_at: '2026-12-21T00:00:00Z' },
      { id: 'w2', owner_id: 'uid-bob', event_type: 'booking.b', received_at: '2026-12-21T00:01:00Z' }
    ];
    const whA = await (await realFetch(base + '/api/webhooks/events', { headers: { Cookie: ckA } })).json();
    assert.equal(whA.events.length, 1);
    assert.equal(whA.events[0].event_type, 'booking.a');

    assert.equal((await realFetch(base + '/api/leads/' + aId, { method: 'DELETE', headers: hA })).status, 200);
    const logout = await realFetch(base + '/auth/logout', { method: 'POST', headers: hA });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie') || '', /Expires=Thu, 01 Jan 1970/);
    assert.equal((await realFetch(base + '/api/leads', { headers: { Cookie: '' } })).status, 401);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});
