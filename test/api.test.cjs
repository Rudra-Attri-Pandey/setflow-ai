const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tempDbPath = path.join(os.tmpdir(), `setflow-api-test-${process.pid}-${Date.now()}.db`);
process.env.DATABASE_PATH = tempDbPath;
process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = 'local-test-only-not-a-production-secret';
process.env.ADMIN_PASSWORD = 'local-test-only';
for (const key of ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','OMNIROUTE_API_KEY','GEMINI_API_KEY','ANTHROPIC_API_KEY','NVIDIA_API_KEY']) delete process.env[key];
test('HTTP validation and application startup', async () => {
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const db = require('../db');
    await db.initDb();
    const config = await db.getAllConfig();
    assert.equal(config.calendar_link, '');
    assert.equal(config.company_name, '');
    assert.doesNotMatch(config.system_prompt, /Apex Consulting/);
    const health = await fetch(base + '/health'); assert.equal(health.status, 200); assert.equal((await health.json()).ok, true);
    const response = await fetch(base + '/api/auth/login', {method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    assert.equal(response.status,400);
    assert.ok((await response.json()).error);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-powered-by'), null);
    const unauthenticated = await fetch(base + '/api/auth/me');
    assert.equal(unauthenticated.status, 401);
    const webhooksUnauth = await fetch(base + '/api/webhooks/events');
    assert.equal(webhooksUnauth.status, 401);

  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    try { fs.unlinkSync(tempDbPath); } catch (_) {}
  }
});


test('Account toolbar is outside routed views and visitor capture is opt-in', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.equal((html.match(/id="vr-account"/g) || []).length, 1);
  assert.ok(html.indexOf('id="vr-account"') < html.indexOf('id="view-dashboard"'));
  assert.match(html, /id="capture-cancel"/);
  assert.match(html, /id="capture-open"/);
  assert.match(js, /getElementById\('capture-cancel'\)\.addEventListener\('click', hideCaptureModal\)/);
  assert.doesNotMatch(js, /async function boot\(\)\s*\{\s*showCaptureModal\(/);
  assert.doesNotThrow(() => new (require('node:vm').Script)(js));
});
