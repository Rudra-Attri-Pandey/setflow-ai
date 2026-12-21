'use strict';
/*
 * SetFlow AI — SQLite Tests (no Firebase mode)
 * Covers: two-account data isolation, SQL injection prevention,
 * storage persistence, API error handling (non-Firebase).
 * These tests run without APP_AUTH_MODE and use unique temp DB paths.
 */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

async function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
  for (const m of ['../firebase-auth','../db','../supabase']) {
    const rp = require.resolve(m);
    if (require.cache[rp]) delete require.cache[rp];
  }
  try { return await fn(); } finally {
    for (const k of Object.keys(vars)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    for (const m of ['../firebase-auth','../db','../supabase']) {
      const rp = require.resolve(m);
      if (require.cache[rp]) delete require.cache[rp];
    }
  }
}

let dbCounter = 0;
function tempDbPath(suffix) {
  dbCounter += 1;
  return path.join(os.tmpdir(), `setflow-test-${suffix}-${process.pid}-${dbCounter}.db`);
}
function cleanupDb(dbPath) {
  try { fs.unlinkSync(dbPath); } catch (_) {}
}

// ============================================================
// Two-account data isolation (SQLite)
// ============================================================

test('two-account data isolation via db.js owner_id scoping',async()=>{
  const dbPath = tempDbPath('isolation');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db=require('../db');
      await db.initDb();
      assert.equal(db.storeMode(),'sqlite');

      const leadAId = await db.createLead('Alice Lead', 'alice@example.com', 'uid-alice');
      assert.ok(leadAId);
      const leadBId = await db.createLead('Bob Lead', 'bob@example.com', 'uid-bob');
      assert.ok(leadBId);
      assert.notEqual(leadAId, leadBId);

      const leadA = await db.getLead(leadAId, 'uid-alice');
      assert.ok(leadA);
      assert.equal(leadA.owner_id, 'uid-alice');

      const cross = await db.getLead(leadBId, 'uid-alice');
      assert.equal(cross, null);

      const leadB = await db.getLead(leadBId, 'uid-bob');
      assert.ok(leadB);
      assert.equal(leadB.owner_id, 'uid-bob');

      const cross2 = await db.getLead(leadAId, 'uid-bob');
      assert.equal(cross2, null);

      const leadsA = await db.getAllLeads('uid-alice');
      assert.equal(leadsA.length, 1);
      assert.equal(leadsA[0].id, leadAId);

      const leadsB = await db.getAllLeads('uid-bob');
      assert.equal(leadsB.length, 1);
      assert.equal(leadsB[0].id, leadBId);

      await db.updateLeadStatus(leadBId, 'booked', 'uid-alice');
      const leadBAfter = await db.getLead(leadBId, 'uid-bob');
      assert.equal(leadBAfter.status, 'unqualified');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

// ============================================================
// SQL injection prevention (SQLite)
// ============================================================

test('SQL injection prevention: ownerId cannot leak cross-account data',async()=>{
  const dbPath = tempDbPath('sqli-all');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db=require('../db');
      await db.initDb();
      assert.equal(db.storeMode(),'sqlite');

      await db.createLead('Alice Lead', 'alice@example.com', 'uid-alice');
      await db.createLead('Bob Lead', 'bob@example.com', 'uid-bob');

      const leads = await db.getAllLeads("' OR '1'='1");
      assert.equal(leads.length, 0, 'SQL injection via ownerId should return 0 rows');

      const leads2 = await db.getAllLeads("' OR 1=1 --");
      assert.equal(leads2.length, 0, 'SQL injection via ownerId (variant 2) should return 0 rows');

      const leads3 = await db.getAllLeads("'; DROP TABLE leads; --");
      assert.equal(leads3.length, 0, 'SQL injection via ownerId (variant 3) should return 0 rows');

      const allAlice = await db.getAllLeads('uid-alice');
      assert.ok(allAlice.length >= 1, 'Alice data should still be intact');
      const allBob = await db.getAllLeads('uid-bob');
      assert.ok(allBob.length >= 1, 'Bob data should still be intact');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

test('SQL injection prevention: getLead owner_id filter is parameterized',async()=>{
  const dbPath = tempDbPath('sqli-getlead');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db=require('../db');
      await db.initDb();
      await db.createLead('Lead A', 'a@example.com', 'owner-a');
      await db.createLead('Lead B', 'b@example.com', 'owner-b');

      const leadsA = await db.getAllLeads('owner-a');
      const leadsB = await db.getAllLeads('owner-b');
      assert.ok(leadsA.length >= 1);
      assert.ok(leadsB.length >= 1);

      const leadIdB = leadsB[0].id;
      const cross = await db.getLead(leadIdB, "owner-a' OR '1'='1");
      assert.equal(cross, null, 'SQL injection in getLead ownerId should not leak cross-account data');

      const valid = await db.getLead(leadsA[0].id, 'owner-a');
      assert.ok(valid, 'Valid ownerId access should work');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

test('SQL injection prevention: updateLeadStatus ownerId filter is parameterized',async()=>{
  const dbPath = tempDbPath('sqli-update');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db=require('../db');
      await db.initDb();
      await db.createLead('Lead X', 'x@example.com', 'owner-x');
      const leads = await db.getAllLeads('owner-x');
      assert.ok(leads.length >= 1);

      await db.updateLeadStatus(leads[0].id, 'booked', "owner-x' OR '1'='1");
      const lead = await db.getLead(leads[0].id, 'owner-x');
      assert.equal(lead.status, 'unqualified', 'SQL injection should not modify data');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

test('SQL injection prevention: deleteLead ownerId filter is parameterized',async()=>{
  const dbPath = tempDbPath('sqli-delete');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db=require('../db');
      await db.initDb();
      await db.createLead('Lead Y', 'y@example.com', 'owner-y');
      const leads = await db.getAllLeads('owner-y');
      assert.ok(leads.length >= 1);

      await db.deleteLead(leads[0].id, "owner-y' OR '1'='1");
      const remaining = await db.getAllLeads('owner-y');
      assert.equal(remaining.length, 1, 'SQL injection should not delete data');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

test('SQL injection prevention: getChatHistory ownerId filter is parameterized',async()=>{
  const dbPath = tempDbPath('sqli-chat');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db=require('../db');
      await db.initDb();
      await db.createLead('Lead Z', 'z@example.com', 'owner-z');
      const leads = await db.getAllLeads('owner-z');
      assert.ok(leads.length >= 1);

      const history = await db.getChatHistory(leads[0].id, "owner-z' OR '1'='1");
      assert.equal(history.length, 0, 'SQL injection should not return chat history');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

// ============================================================
// Storage persistence (SQLite)
// ============================================================

test('storage persistence: leads are created and retrievable',async()=>{
  const dbPath = tempDbPath('persist-leads');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db = require('../db');
      await db.initDb();
      assert.equal(db.storeMode(),'sqlite');
      await db.createLead('Persistent Lead', 'persist@example.com', 'uid-persist');
      const leads = await db.getAllLeads('uid-persist');
      assert.ok(leads.length >= 1, 'Lead should be retrievable after creation');
      assert.equal(leads[0].name, 'Persistent Lead');
      assert.equal(leads[0].owner_id, 'uid-persist');

      // Data is written to disk via saveDb() in createLead; re-init reads from disk
      delete require.cache[require.resolve('../db')];
      const db2 = require('../db');
      await new Promise(r=>setTimeout(r,50));
      await db2.initDb();
      const again = await db2.getAllLeads('uid-persist');
      assert.ok(again.length >= 1, 'Lead should persist across module reload');
      assert.equal(again[0].name, 'Persistent Lead');
      assert.equal(again[0].owner_id, 'uid-persist');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

test('storage persistence: chat history is created and retrievable',async()=>{
  const dbPath = tempDbPath('persist-chat');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db = require('../db');
      await db.initDb();
      await db.createLead('Chat Lead', 'chat@example.com', 'uid-chat');
      const leads = await db.getAllLeads('uid-chat');
      assert.ok(leads.length >= 1);

      await db.addChatMessage(leads[0].id, 'user', 'Hello', 'uid-chat');
      await db.addChatMessage(leads[0].id, 'assistant', 'Hi there', 'uid-chat');

      const history = await db.getChatHistory(leads[0].id, 'uid-chat');
      assert.equal(history.length, 2, 'Chat history should be retrievable');
      assert.equal(history[0].message, 'Hello');
      assert.equal(history[1].message, 'Hi there');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

test('storage persistence: owner-scoped isolation survives reload',async()=>{
  const dbPath = tempDbPath('persist-iso');
  cleanupDb(dbPath);
  try {
    await withEnv({DATABASE_PATH: dbPath}, async()=>{
      const db = require('../db');
      await db.initDb();
      await db.createLead('Account A Lead', 'a@example.com', 'owner-a');
      await db.createLead('Account B Lead', 'b@example.com', 'owner-b');

      const leadsA = await db.getAllLeads('owner-a');
      assert.ok(leadsA.length >= 1);
      assert.equal(leadsA[0].name, 'Account A Lead');

      const leadsB = await db.getAllLeads('owner-b');
      assert.ok(leadsB.length >= 1);
      assert.equal(leadsB[0].name, 'Account B Lead');

      const cross = await db.getLead(leadsB[0].id, 'owner-a');
      assert.equal(cross, null, 'Cross-account access blocked');

      // Reload module and re-verify isolation
      delete require.cache[require.resolve('../db')];
      const db2 = require('../db');
      await new Promise(r=>setTimeout(r,50));
      await db2.initDb();
      const leadsA2 = await db2.getAllLeads('owner-a');
      assert.ok(leadsA2.length >= 1, 'Account A data persists after reload');
      const cross2 = await db2.getLead(leadsB[0].id, 'owner-a');
      assert.equal(cross2, null, 'Cross-account access blocked after reload');
    });
  } finally {
    cleanupDb(dbPath);
  }
});

// ============================================================
// API error handling (non-Firebase)
// ============================================================

test('API error handling: nonexistent route returns 404',async()=>{
  await withEnv({}, async()=>{
    const app=express();app.use(express.json());
    const auth=require('../firebase-auth');
    auth.install(app,{requireAccount:()=>false,storageReady:()=>true});
    const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base='http://127.0.0.1:'+server.address().port;
    try{
      const res=await fetch(base+'/api/nonexistent');
      assert.equal(res.status,404);
    }finally{await new Promise(r=>server.close(r));}
  });
});

test('API error handling: malformed JSON body handled gracefully',async()=>{
  await withEnv({}, async()=>{
    const app=express();app.use(express.json());
    const auth=require('../firebase-auth');
    auth.install(app,{requireAccount:()=>false,storageReady:()=>true});
    app.post('/api/echo',(_q,r)=>r.json({ok:true}));
    const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base='http://127.0.0.1:'+server.address().port;
    try{
      const res=await fetch(base+'/api/echo',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:'not valid json{{{'
      });
      assert.ok(res.status === 400);
    }finally{await new Promise(r=>server.close(r));}
  });
});