'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

function tempDb(tag) {
  return path.join(os.tmpdir(), `setflow-03r3-${tag}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
}

function resetModules() {
  for (const m of ['../firebase-auth', '../supabase', '../db', '../server']) {
    try { delete require.cache[require.resolve(m)]; } catch (_) {}
  }
}

test('SQLite config table supports composite (owner_id, key) isolation', async () => {
  const dbPath = tempDb('cfg-iso');
  const prev = process.env.DATABASE_PATH;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.APP_AUTH_MODE;
  process.env.DATABASE_PATH = dbPath;
  resetModules();
  try {
    const db = require('../db');
    await db.initDb();
    await db.setConfig('company_name', 'AliceCo', 'uid-alice');
    await db.setConfig('company_name', 'BobCo', 'uid-bob');
    await db.setConfig('company_name', 'GlobalCo', '');

    assert.equal(await db.getConfig('company_name', 'uid-alice'), 'AliceCo');
    assert.equal(await db.getConfig('company_name', 'uid-bob'), 'BobCo');
    assert.equal(await db.getConfig('company_name', ''), 'GlobalCo');
    assert.equal(await db.getConfig('company_name', 'uid-carol'), null);

    await db.setConfig('company_name', 'AliceCo2', 'uid-alice');
    assert.equal(await db.getConfig('company_name', 'uid-alice'), 'AliceCo2');
    assert.equal(await db.getConfig('company_name', 'uid-bob'), 'BobCo');
    assert.equal((await db.getAllConfig('uid-alice')).company_name, 'AliceCo2');
    assert.equal((await db.getAllConfig('uid-bob')).company_name, 'BobCo');
    assert.equal((await db.getAllConfig('')).company_name, 'GlobalCo');
  } finally {
    if (prev === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = prev;
    resetModules();
    try { fs.unlinkSync(dbPath); } catch (_) {}
  }
});

test('SQLite backward-compatible migration upgrades legacy config table without owner_id', async () => {
  const dbPath = tempDb('cfg-mig');
  const prev = process.env.DATABASE_PATH;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.APP_AUTH_MODE;
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const legacy = new SQL.Database();
  legacy.run('CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  legacy.run("INSERT INTO config (key, value) VALUES ('company_name', 'LegacyCo')");
  legacy.run('CREATE TABLE leads (id TEXT PRIMARY KEY, name TEXT, email TEXT, status TEXT DEFAULT \'unqualified\', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  legacy.run('CREATE TABLE chat_history (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id TEXT NOT NULL, sender TEXT NOT NULL, message TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  legacy.run('CREATE TABLE webhook_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT, payload TEXT NOT NULL, matched_lead_id TEXT, received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  fs.writeFileSync(dbPath, Buffer.from(legacy.export()));

  process.env.DATABASE_PATH = dbPath;
  resetModules();
  try {
    const db = require('../db');
    await db.initDb();
    assert.equal(await db.getConfig('company_name', ''), 'LegacyCo');
    assert.equal(await db.getConfig('company_name', 'uid-alice'), null);
    await db.setConfig('company_name', 'AliceCo', 'uid-alice');
    await db.setConfig('company_name', 'BobCo', 'uid-bob');
    assert.equal(await db.getConfig('company_name', ''), 'LegacyCo');
    assert.equal(await db.getConfig('company_name', 'uid-alice'), 'AliceCo');
    assert.equal(await db.getConfig('company_name', 'uid-bob'), 'BobCo');

    // Verify PRAGMA schema has composite primary key (owner_id, key)
    const migrated = new SQL.Database(fs.readFileSync(dbPath));
    const cols = migrated.exec('PRAGMA table_info(config)')[0].values;
    const ownerCol = cols.find(c => c[1] === 'owner_id');
    assert.ok(ownerCol, 'config table must contain owner_id column');
    assert.equal(cols.filter(c => c[5] > 0).length, 2, 'config table must have 2-column composite PK');
  } finally {
    if (prev === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = prev;
    resetModules();
    try { fs.unlinkSync(dbPath); } catch (_) {}
  }
});

test('SQLite DB errors are surfaced instead of silently swallowed', async () => {
  const dbPath = tempDb('cfg-err');
  const prev = process.env.DATABASE_PATH;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.APP_AUTH_MODE;
  process.env.DATABASE_PATH = dbPath;
  resetModules();
  try {
    const db = require('../db');
    const sqlite = await db.initDb();
    sqlite.run('DROP TABLE config');
    await assert.rejects(() => db.setConfig('k', 'v', 'uid-a'), /no such table: config/i);
    await assert.rejects(() => db.getConfig('k', 'uid-a'), /no such table: config/i);
  } finally {
    if (prev === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = prev;
    resetModules();
    try { fs.unlinkSync(dbPath); } catch (_) {}
  }
});

test('legacy Supabase inserts omit owner_id while owner-scoped filters are consistent', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url));
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ method: opts.method || 'GET', path: u.pathname + u.search, body });
    if (opts.method === 'POST') return Response.json([{ id: 'new-1' }], { status: 201 });
    if (u.pathname.endsWith('/setflow_config') && (!opts.method || opts.method === 'GET')) {
      return Response.json([{ key: 'company_name', value: 'Existing' }]);
    }
    return Response.json([]);
  });
  const saved = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    mode: process.env.APP_AUTH_MODE,
  };
  process.env.SUPABASE_URL = 'https://mock.supabase.local';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-role-key';
  delete process.env.APP_AUTH_MODE;
  resetModules();
  try {
    const db = require('../db');
    await db.createLead('Visitor', 'v@example.com', null);
    await db.addChatMessage('lead-1', 'user', 'hi', null);
    await db.insertWebhookEvent('booking', '{"ok":true}', 'lead-1', null);
    await db.setConfig('company_name', 'Updated', 'owner-a');
    await db.getConfig('company_name', 'owner-a');
    await db.deleteLead('lead-1', 'owner-a');

    const posts = calls.filter(c => c.method === 'POST');
    assert.ok(posts.length >= 3);
    for (const p of posts) assert.equal(Object.hasOwn(p.body, 'owner_id'), false, `Unexpected owner_id on ${p.path}`);

    const cfgGet = calls.find(c => c.method === 'GET' && c.path.includes('setflow_config') && c.path.includes('owner_id=eq.owner-a'));
    assert.ok(cfgGet, 'getConfig with ownerId must filter by owner_id');
    const cfgPatch = calls.find(c => c.method === 'PATCH' && c.path.includes('setflow_config'));
    assert.match(cfgPatch.path, /owner_id=eq\.owner-a/);
    const chatDel = calls.find(c => c.method === 'DELETE' && c.path.includes('setflow_chat_history'));
    assert.match(chatDel.path, /owner_id=eq\.owner-a/);
  } finally {
    if (saved.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = saved.url;
    if (saved.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = saved.key;
    if (saved.mode === undefined) delete process.env.APP_AUTH_MODE; else process.env.APP_AUTH_MODE = saved.mode;
    resetModules();
  }
});

test('GET /api/webhooks/events returns { events, lastReceived } when authenticated', async () => {
  const dbPath = tempDb('wh');
  const prev = { db: process.env.DATABASE_PATH, jwt: process.env.JWT_SECRET, pw: process.env.ADMIN_PASSWORD, mode: process.env.APP_AUTH_MODE, sb: process.env.SUPABASE_URL };
  process.env.DATABASE_PATH = dbPath;
  process.env.JWT_SECRET = 'synthetic-jwt-secret-03r3';
  process.env.ADMIN_PASSWORD = 'synthetic-admin-password';
  delete process.env.APP_AUTH_MODE;
  delete process.env.SUPABASE_URL;
  resetModules();
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const db = require('../db');
    await db.initDb();
    await db.insertWebhookEvent('booking.created', '{"sample":true}', null, null);
    const unauth = await fetch(base + '/api/webhooks/events');
    assert.equal(unauth.status, 401);
    const regRes = await fetch(base + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Admin', email: 'wh-test@example.com', password: 'synthetic-password-123' })
    });
    assert.equal(regRes.status, 200);
    const { token } = await regRes.json();
    const res = await fetch(base + '/api/webhooks/events', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.events));
    assert.equal(body.events.length, 1);
    assert.equal(body.events[0].event_type, 'booking.created');
    assert.ok(body.lastReceived);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    if (prev.db === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = prev.db;
    if (prev.jwt === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = prev.jwt;
    if (prev.pw === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = prev.pw;
    if (prev.mode === undefined) delete process.env.APP_AUTH_MODE; else process.env.APP_AUTH_MODE = prev.mode;
    if (prev.sb === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = prev.sb;
    resetModules();
    try { fs.unlinkSync(dbPath); } catch (_) {}
  }
});

test('account-schema.sql is idempotent, restores RLS policies, and avoids invalid Postgres syntax', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'account-schema.sql'), 'utf8');
  const sql = raw.replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /add\s+constraint\s+if\s+not\s+exists/i);
  assert.doesNotMatch(sql, /default\s*\(\s*\(\s*select/i);
  assert.doesNotMatch(sql, /matched_lead_id\s+is\s+TEXT/i);
  assert.match(sql, /create\s+index\s+if\s+not\s+exists/i);
  assert.match(sql, /check\s*\(\s*length\(owner_id\)\s+between\s+1\s+and\s+128\s*\)/i);
  for (const policy of ['owner_select', 'owner_insert', 'owner_update', 'owner_delete']) {
    assert.match(sql, new RegExp(policy), `Missing RLS policy ${policy}`);
  }
  assert.match(sql, /void-reformer-auth/);
  assert.match(sql, /email_verified/);
  assert.match(sql, /sign_in_provider/);
});
