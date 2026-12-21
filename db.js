const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { sbConfigured, sbInsert, sbList, sbGet, sbUpdate, sbRequest } = require('./supabase');
const firebaseAuth = require('./firebase-auth');

const isVercel = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION;
const DB_DIR = isVercel ? '/tmp' : __dirname;
const DB_PATH = process.env.DATABASE_PATH || path.join(DB_DIR, 'appointment_setter.db');

// Supabase PostgREST table names (dual-mode: used only when sbConfigured())
const T = {
  users: 'setflow_users',
  leads: 'setflow_leads',
  chat: 'setflow_chat_history',
  config: 'setflow_config',
  webhooks: 'setflow_webhook_events'
};

let db = null;
let initPromise = null;

const oldDemoPrompt = `You are a professional appointment setting assistant for Apex Consulting.
Your goal is to answer visitor questions briefly (under 2 sentences) and guide them to schedule a discovery call.
Services offered: Custom SaaS Development, UI/UX Design, AI Integration.
Rate: $150/hr for consulting and development.

Rules:
- Be warm, concise, and professional.
- If the user asks about pricing, services, or process, answer briefly and then suggest booking a call.
- If the user agrees to book, respond with the calendar link and include the tag [ACTION_BOOK_MEETING] at the end.
- If the user provides their name or email, acknowledge it.
- Never make up information. If unsure, suggest the discovery call for details.`;

const defaultPrompt = 'Use the configured business details to help visitors request appointments. Say when information is unavailable.';

const defaults = {
  system_prompt: defaultPrompt,
  calendar_link: '',
  company_name: '',
  admin_name: '',
  admin_email: ''
};

const oldDemoDefaults = { system_prompt: oldDemoPrompt, calendar_link: 'https://calendly.com/apex-consulting/discovery', company_name: 'Apex Consulting', admin_name: 'Solo Builder', admin_email: 'admin@setflow.ai' };

function readConfigValue(key, value) {
  return Object.hasOwn(oldDemoDefaults, key) && value === oldDemoDefaults[key] ? defaults[key] : value;
}

// Legacy TEXT-JSON columns may come back as strings from old rows; parse-if-string.
function maybeParseJson(v) {
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch (_) { return v; }
  }
  return v;
}

// Which store is active for this process.
function storeMode() {
  return sbConfigured() ? 'supabase' : 'sqlite';
}

// Degraded-mode visibility: name the store actually serving requests.
// 'supabase' when PostgREST is configured, 'sqlite-wasm' when the in-process
// sql.js database initialized, 'unavailable' if initialization failed.
function storageTier() {
  if (sbConfigured()) return 'supabase';
  return db ? 'sqlite-wasm' : 'unavailable';
}

function saveDb() {
  if (!db) return;
  try {
    const data = db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
  } catch (err) {
    console.error('[DB] Save warning:', err.message);
  }
}

async function initDb() {
  if(require('./firebase-auth').enabled)return null;
  if (sbConfigured()) {
    // Supabase mode: tables already exist remotely; seed default config keys once.
    if (!initPromise) {
      initPromise = (async () => {
        try {
          const rows = await sbList(T.config);
          const have = new Set(rows.map(r => r.key));
          for (const [key, value] of Object.entries(defaults)) {
            if (!have.has(key)) {
              try {
                await sbInsert(T.config, { key, value });
              } catch (e) {
                console.warn('[DB] Supabase default config seed warning:', key, e.message);
              }
            }
          }
        } catch (err) {
          console.error('[DB] Supabase init warning:', err.message);
        }
      })();
    }
    return initPromise;
  }

  if (db) return db;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const initSqlJs = require('sql.js');
      const SQL = await initSqlJs();

      if (fs.existsSync(DB_PATH)) {
        try {
          const fileBuffer = fs.readFileSync(DB_PATH);
          db = new SQL.Database(fileBuffer);
        } catch (readErr) {
          console.warn('[DB] Failed to load existing DB, initializing fresh:', readErr.message);
          db = new SQL.Database();
        }
      } else {
        db = new SQL.Database();
      }

      db.run(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      db.run(`
        CREATE TABLE IF NOT EXISTS leads (
          id TEXT PRIMARY KEY,
          name TEXT,
          email TEXT,
          status TEXT DEFAULT 'unqualified',
          owner_id TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      db.run(`
        CREATE TABLE IF NOT EXISTS chat_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id TEXT NOT NULL,
          sender TEXT NOT NULL,
          message TEXT NOT NULL,
          owner_id TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (lead_id) REFERENCES leads(id)
        )
      `);

      db.run(`
        CREATE TABLE IF NOT EXISTS config (
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          owner_id TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (owner_id, key)
        )
      `);

      db.run(`
        CREATE TABLE IF NOT EXISTS webhook_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_type TEXT,
          payload TEXT NOT NULL,
          matched_lead_id TEXT,
          owner_id TEXT,
          received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // Backward-compatible schema migrations (checked via PRAGMA so no errors are swallowed)
      const tableCols = (name) => {
        const res = db.exec(`PRAGMA table_info(${name})`);
        if (!res.length) return [];
        return res[0].values.map(v => ({ name: v[1], pk: v[5] }));
      };
      if (!tableCols('leads').some(c => c.name === 'owner_id')) {
        db.run('ALTER TABLE leads ADD COLUMN owner_id TEXT');
      }
      if (!tableCols('chat_history').some(c => c.name === 'owner_id')) {
        db.run('ALTER TABLE chat_history ADD COLUMN owner_id TEXT');
      }
      if (!tableCols('webhook_events').some(c => c.name === 'owner_id')) {
        db.run('ALTER TABLE webhook_events ADD COLUMN owner_id TEXT');
      }
      const configCols = tableCols('config');
      const configHasOwner = configCols.some(c => c.name === 'owner_id');
      const configPkCount = configCols.filter(c => c.pk > 0).length;
      if (!configHasOwner || configPkCount < 2) {
        db.run('BEGIN TRANSACTION');
        try {
          db.run('DROP TABLE IF EXISTS config_new');
          db.run(`
            CREATE TABLE config_new (
              key TEXT NOT NULL,
              value TEXT NOT NULL,
              owner_id TEXT NOT NULL DEFAULT '',
              PRIMARY KEY (owner_id, key)
            )
          `);
          if (configHasOwner) {
            db.run("INSERT OR REPLACE INTO config_new (key, value, owner_id) SELECT key, value, COALESCE(owner_id, '') FROM config");
          } else {
            db.run("INSERT OR REPLACE INTO config_new (key, value, owner_id) SELECT key, value, '' FROM config");
          }
          db.run('DROP TABLE config');
          db.run('ALTER TABLE config_new RENAME TO config');
          db.run('COMMIT');
        } catch (migErr) {
          try { db.run('ROLLBACK'); } catch (rbErr) { console.error('[DB] Rollback error:', rbErr.message); }
          throw migErr;
        }
      }

      for (const [key, value] of Object.entries(defaults)) {
        try {
          db.run("INSERT OR IGNORE INTO config (owner_id, key, value) VALUES ('', ?, ?)", [key, value]);
        } catch (e) {
          console.warn('[DB] Default config seed warning:', key, e.message);
        }
      }

      saveDb();
      return db;
    } catch (err) {
      console.error('[DB] Initialization error:', err.message);
      return null;
    }
  })();

  return initPromise;
}

function getOne(sql, params = []) {
  if (!db) return null;
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    return stmt.step() ? stmt.getAsObject() : null;
  } catch (e) {
    console.error('[DB] getOne error:', e.message);
    throw e;
  } finally {
    stmt.free();
  }
}

function getAll(sql, params = []) {
  if (!db) return [];
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const results = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    return results;
  } catch (e) {
    console.error('[DB] getAll error:', e.message);
    throw e;
  } finally {
    stmt.free();
  }
}

module.exports = {
  initDb,
  storeMode,
  storageTier,

  async createLead(name, email, ownerId) {
    if (sbConfigured()) {
      const row = await sbInsert(T.leads, { name: name || null, email: email || null, ...(firebaseAuth.enabled ? { owner_id: ownerId || null } : {}) });
      return row ? row.id : uuidv4();
    }
    const id = uuidv4();
    if (!db) return id;
    try {
      db.run('INSERT INTO leads (id, name, email, owner_id) VALUES (?, ?, ?, ?)', [id, name || null, email || null, ownerId || null]);
      saveDb();
    } catch (e) {
      console.error('[DB] createLead error:', e.message);
      throw e;
    }
    return id;
  },

  async getLead(id, ownerId) {
    if (sbConfigured()) {
      const rows = await sbList(T.leads, { filter: { id: `eq.${id}` }, limit: 1 });
      const row = rows[0];
      if (!row) return null;
      if (ownerId && row.owner_id !== ownerId) return null;
      return row;
    }
    const sql = ownerId ? 'SELECT * FROM leads WHERE id = ? AND owner_id = ?' : 'SELECT * FROM leads WHERE id = ?';
    const params = ownerId ? [id, ownerId] : [id];
    return getOne(sql, params);
  },

  async updateLeadStatus(id, status, ownerId) {
    if (sbConfigured()) {
      const params = ownerId ? { id: `eq.${id}`, owner_id: `eq.${ownerId}` } : { id: `eq.${id}` };
      await sbRequest(T.leads, { method: 'PATCH', params, body: { status } });
      return;
    }
    if (!db) return;
    try {
      const sql = ownerId ? 'UPDATE leads SET status = ? WHERE id = ? AND owner_id = ?' : 'UPDATE leads SET status = ? WHERE id = ?';
      const params = ownerId ? [status, id, ownerId] : [status, id];
      db.run(sql, params);
      saveDb();
    } catch (e) {
      console.error('[DB] updateLeadStatus error:', e.message);
      throw e;
    }
  },

  async updateLeadInfo(id, { name, email }, ownerId) {
    if (sbConfigured()) {
      const patch = {};
      if (name) patch.name = name;
      if (email) patch.email = email;
      if (Object.keys(patch).length > 0) {
        const params = ownerId ? { id: `eq.${id}`, owner_id: `eq.${ownerId}` } : { id: `eq.${id}` };
        await sbRequest(T.leads, { method: 'PATCH', params, body: patch });
      }
      return;
    }
    if (!db) return;
    try {
      if (name) { db.run(ownerId ? 'UPDATE leads SET name = ? WHERE id = ? AND owner_id = ?' : 'UPDATE leads SET name = ? WHERE id = ?', ownerId ? [name, id, ownerId] : [name, id]); }
      if (email) { db.run(ownerId ? 'UPDATE leads SET email = ? WHERE id = ? AND owner_id = ?' : 'UPDATE leads SET email = ? WHERE id = ?', ownerId ? [email, id, ownerId] : [email, id]); }
      saveDb();
    } catch (e) {
      console.error('[DB] updateLeadInfo error:', e.message);
      throw e;
    }
  },

  async getAllLeads(ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { owner_id: `eq.${ownerId}` } : {};
      return sbList(T.leads, { filter, order: 'created_at.desc,id.asc' });
    }
    const sql = ownerId ? 'SELECT * FROM leads WHERE owner_id = ? ORDER BY created_at DESC' : 'SELECT * FROM leads ORDER BY created_at DESC';
    const params = ownerId ? [ownerId] : [];
    return getAll(sql, params);
  },

  async addChatMessage(leadId, sender, message, ownerId) {
    if (sbConfigured()) {
      await sbInsert(T.chat, { lead_id: leadId, sender, message, ...(firebaseAuth.enabled ? { owner_id: ownerId || null } : {}) });
      return;
    }
    if (!db) return;
    try {
      db.run('INSERT INTO chat_history (lead_id, sender, message, owner_id) VALUES (?, ?, ?, ?)', [leadId, sender, message, ownerId || null]);
      saveDb();
    } catch (e) {
      console.error('[DB] addChatMessage error:', e.message);
      throw e;
    }
  },

  async getChatHistory(leadId, ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { lead_id: `eq.${leadId}`, owner_id: `eq.${ownerId}` } : { lead_id: `eq.${leadId}` };
      return sbList(T.chat, { filter, order: 'created_at.asc,id.asc' });
    }
    const sql = ownerId ? 'SELECT * FROM chat_history WHERE lead_id = ? AND owner_id = ? ORDER BY created_at ASC' : 'SELECT * FROM chat_history WHERE lead_id = ? ORDER BY created_at ASC';
    const params = ownerId ? [leadId, ownerId] : [leadId];
    return getAll(sql, params);
  },

  async getConfig(key, ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { key: `eq.${key}`, owner_id: `eq.${ownerId}` } : { key: `eq.${key}` };
      const rows = await sbList(T.config, { filter, limit: 1 });
      return readConfigValue(key, rows[0]?.value ?? (require('./firebase-auth').enabled ? defaults[key] ?? null : null));
    }
    const scope = ownerId || '';
    const row = getOne('SELECT value FROM config WHERE owner_id = ? AND key = ?', [scope, key]);
    return readConfigValue(key, row?.value ?? null);
  },

  async setConfig(key, value, ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { key: `eq.${key}`, owner_id: `eq.${ownerId}` } : { key: `eq.${key}` };
      const rows = await sbList(T.config, { filter, limit: 1 });
      if (rows[0]) {
        await sbRequest(T.config, { method: 'PATCH', params: filter, body: { value } });
      } else {
        await sbInsert(T.config, { key, value, ...(firebaseAuth.enabled ? { owner_id: ownerId || null } : {}) });
      }
      return;
    }
    if (!db) return;
    const scope = ownerId || '';
    try {
      db.run('INSERT OR REPLACE INTO config (owner_id, key, value) VALUES (?, ?, ?)', [scope, key, value]);
      saveDb();
    } catch (e) {
      console.error('[DB] setConfig error:', e.message);
      throw e;
    }
  },

  async getAllConfig(ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { owner_id: `eq.${ownerId}` } : {};
      const rows = await sbList(T.config, { filter });
      return {...(require('./firebase-auth').enabled?defaults:{}),...Object.fromEntries(rows.map(r => [r.key,readConfigValue(r.key,r.value)]))};
    }
    const scope = ownerId || '';
    const rows = getAll('SELECT key, value FROM config WHERE owner_id = ?', [scope]);
    return Object.fromEntries(rows.map(r => [r.key, readConfigValue(r.key, r.value)]));
  },

  async getStats(ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { owner_id: `eq.${ownerId}` } : {};
      const leads = await sbList(T.leads, { filter });
      return {
        totalLeads: leads.length,
        qualified: leads.filter(l => l.status === 'qualified').length,
        booked: leads.filter(l => l.status === 'booked').length
      };
    }
    const sql = ownerId ? 'SELECT COUNT(*) as count FROM leads WHERE owner_id = ?' : 'SELECT COUNT(*) as count FROM leads';
    const params = ownerId ? [ownerId] : [];
    const totalLeadsRow = getOne(sql, params);
    const qualifiedRow = getOne(ownerId ? "SELECT COUNT(*) as count FROM leads WHERE status = 'qualified' AND owner_id = ?" : "SELECT COUNT(*) as count FROM leads WHERE status = 'qualified'", params);
    const bookedRow = getOne(ownerId ? "SELECT COUNT(*) as count FROM leads WHERE status = 'booked' AND owner_id = ?" : "SELECT COUNT(*) as count FROM leads WHERE status = 'booked'", params);
    return {
      totalLeads: totalLeadsRow ? totalLeadsRow.count : 0,
      qualified: qualifiedRow ? qualifiedRow.count : 0,
      booked: bookedRow ? bookedRow.count : 0
    };
  },

  async getRecentBookings(limit = 5, ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { status: 'eq.booked', owner_id: `eq.${ownerId}` } : { status: 'eq.booked' };
      const rows = await sbList(T.leads, { filter, order: 'created_at.desc,id.asc', limit });
      return rows.map(r => ({ name: r.name, email: r.email, created_at: r.created_at }));
    }
    const sql = ownerId ? `SELECT l.name, l.email, l.created_at FROM leads l WHERE l.status = 'booked' AND l.owner_id = ? ORDER BY l.created_at DESC LIMIT ?` : `SELECT l.name, l.email, l.created_at FROM leads l WHERE l.status = 'booked' ORDER BY l.created_at DESC LIMIT ?`;
    const params = ownerId ? [ownerId, limit] : [limit];
    return getAll(sql, params);
  },

  async deleteLead(id, ownerId) {
    if (sbConfigured()) {
      const params = ownerId ? { id: `eq.${id}`, owner_id: `eq.${ownerId}` } : { id: `eq.${id}` };
      const chatParams = ownerId ? { lead_id: `eq.${id}`, owner_id: `eq.${ownerId}` } : { lead_id: `eq.${id}` };
      await sbRequest(T.chat, { method: 'DELETE', params: chatParams });
      await sbRequest(T.leads, { method: 'DELETE', params });
      return;
    }
    if (!db) return;
    try {
      const sql = ownerId ? 'DELETE FROM chat_history WHERE lead_id = ? AND owner_id = ?' : 'DELETE FROM chat_history WHERE lead_id = ?';
      const params = ownerId ? [id, ownerId] : [id];
      db.run(sql, params);
      db.run(ownerId ? 'DELETE FROM leads WHERE id = ? AND owner_id = ?' : 'DELETE FROM leads WHERE id = ?', ownerId ? [id, ownerId] : [id]);
      saveDb();
    } catch (e) {
      console.error('[DB] deleteLead error:', e.message);
      throw e;
    }
  },

  async getLeadsByStatus(status, ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { status: `eq.${status}`, owner_id: `eq.${ownerId}` } : { status: `eq.${status}` };
      return sbList(T.leads, { filter, order: 'created_at.desc,id.asc' });
    }
    const sql = ownerId ? 'SELECT * FROM leads WHERE status = ? AND owner_id = ? ORDER BY created_at DESC' : 'SELECT * FROM leads WHERE status = ? ORDER BY created_at DESC';
    const params = ownerId ? [status, ownerId] : [status];
    return getAll(sql, params);
  },

  async insertWebhookEvent(eventType, payloadStr, matchedLeadId, ownerId) {
    if (sbConfigured()) {
      // payload is jsonb: store the JSON object itself (parse legacy stringified payloads)
      await sbInsert(T.webhooks, {
        event_type: eventType,
        payload: maybeParseJson(payloadStr),
        matched_lead_id: matchedLeadId || null,
        ...(firebaseAuth.enabled ? { owner_id: ownerId || null } : {})
      });
      return;
    }
    if (!db) return;
    try {
      db.run('INSERT INTO webhook_events (event_type, payload, matched_lead_id, owner_id) VALUES (?, ?, ?, ?)',
        [eventType, payloadStr, matchedLeadId || null, ownerId || null]);
      saveDb();
    } catch (e) {
      console.error('[DB] insertWebhookEvent error:', e.message);
      throw e;
    }
  },

  async getRecentWebhookEvents(limit = 20, ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { owner_id: `eq.${ownerId}` } : {};
      const rows = await sbList(T.webhooks, { filter, order: 'received_at.desc,id.asc', limit });
      return rows.map(r => ({ ...r, payload: maybeParseJson(r.payload) }));
    }
    const sql = ownerId
      ? 'SELECT * FROM webhook_events WHERE owner_id = ? ORDER BY received_at DESC LIMIT ?'
      : 'SELECT * FROM webhook_events ORDER BY received_at DESC LIMIT ?';
    const params = ownerId ? [ownerId, limit] : [limit];
    return getAll(sql, params);
  },

  async getLastWebhookTimestamp(ownerId) {
    if (sbConfigured()) {
      const filter = ownerId ? { owner_id: `eq.${ownerId}` } : {};
      const rows = await sbList(T.webhooks, { filter, order: 'received_at.desc,id.asc', limit: 1 });
      return rows[0] ? rows[0].received_at : null;
    }
    const sql = ownerId
      ? 'SELECT received_at FROM webhook_events WHERE owner_id = ? ORDER BY received_at DESC LIMIT 1'
      : 'SELECT received_at FROM webhook_events ORDER BY received_at DESC LIMIT 1';
    const params = ownerId ? [ownerId] : [];
    const row = getOne(sql, params);
    return row ? row.received_at : null;
  },

  async createUser(name, email, passwordHash) {
    if (sbConfigured()) {
      const row = await sbInsert(T.users, { name, email: email.toLowerCase(), password_hash: passwordHash });
      return { id: row.id, name: row.name, email: row.email };
    }
    const id = uuidv4();
    if (!db) return { id, name, email: email.toLowerCase() };
    try {
      db.run(
        'INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)',
        [id, name, email.toLowerCase(), passwordHash]
      );
      saveDb();
    } catch (e) {
      console.error('[DB] createUser error:', e.message);
      throw e;
    }
    return { id, name, email: email.toLowerCase() };
  },

  async findUserByEmail(email) {
    if (sbConfigured()) {
      const rows = await sbList(T.users, { filter: { email: `eq.${email.toLowerCase()}` }, limit: 1 });
      return rows[0] || null;
    }
    return getOne('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);
  },

  async findUserById(id) {
    if (sbConfigured()) {
      const rows = await sbList(T.users, { filter: { id: `eq.${id}` }, limit: 1 });
      const u = rows[0];
      return u ? { id: u.id, name: u.name, email: u.email, created_at: u.created_at } : null;
    }
    return getOne('SELECT id, name, email, created_at FROM users WHERE id = ?', [id]);
  }
};
