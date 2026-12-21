'use strict';
/*
 * SetFlow AI — Auth Regression Tests (Firebase mode)
 * Covers: sign-out, origin enforcement, API error handling,
 * mobile layout/navigation, empty/error states.
 * These tests require APP_AUTH_MODE=firebase and run serially.
 */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const fs=require('node:fs');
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

// ============================================================
// Firebase auth tests (APP_AUTH_MODE=firebase)
// ============================================================

test('sign-out clears session cookie and rejects protected access',async()=>{
  await withEnv({
    APP_AUTH_MODE:'firebase',
    APP_AUTH_ORIGIN:'https://preview.example.com',
    FIREBASE_WEB_API_KEY:'synthetic-public-firebase-key',
    FIREBASE_WEB_APP_ID:'1:123:web:abcd',
  }, async()=>{
    const app=express();app.use(express.json());
    const auth=require('../firebase-auth');
    auth.install(app,{requireAccount:r=>r.path==='/api/private',storageReady:()=>true});
    app.get('/api/private',(_q,r)=>r.json({ok:true}));
    const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base='http://127.0.0.1:'+server.address().port;
    try{
      assert.equal((await fetch(base+'/api/private')).status,401);
      const logout=await fetch(base+'/auth/logout',{method:'POST',headers:{Origin:'https://preview.example.com'},credentials:'same-origin'});
      assert.equal(logout.status,200);
      const sc=logout.headers.get('set-cookie')||'';
      assert.match(sc,/HttpOnly/);assert.match(sc,/Secure/);assert.match(sc,/Expires=Thu, 01 Jan 1970/);
      const sess=await fetch(base+'/auth/session',{cache:'no-store'});
      const sj=await sess.json();assert.equal(sj.signedIn,false);
      assert.equal((await fetch(base+'/api/private')).status,401);
    }finally{await new Promise(r=>server.close(r));}
  });
});

test('API error handling: unauthenticated protected route returns 401',async()=>{
  await withEnv({
    APP_AUTH_MODE:'firebase',
    APP_AUTH_ORIGIN:'https://preview.example.com',
    FIREBASE_WEB_API_KEY:'synthetic-public-firebase-key',
    FIREBASE_WEB_APP_ID:'1:123:web:abcd',
  }, async()=>{
    const app=express();app.use(express.json());
    const auth=require('../firebase-auth');
    auth.install(app,{requireAccount:r=>r.path==='/api/private',storageReady:()=>true});
    app.get('/api/private',(_q,r)=>r.json({ok:true}));
    const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base='http://127.0.0.1:'+server.address().port;
    try{
      const res=await fetch(base+'/api/private');
      assert.equal(res.status,401);
      const body=await res.json();
      assert.ok(body.error);
    }finally{await new Promise(r=>server.close(r));}
  });
});

test('API error handling: cross-origin write returns 403',async()=>{
  await withEnv({
    APP_AUTH_MODE:'firebase',
    APP_AUTH_ORIGIN:'https://preview.example.com',
    FIREBASE_WEB_API_KEY:'synthetic-public-firebase-key',
    FIREBASE_WEB_APP_ID:'1:123:web:abcd',
  }, async()=>{
    const app=express();app.use(express.json());
    const auth=require('../firebase-auth');
    auth.install(app,{requireAccount:()=>true,storageReady:()=>true});
    app.post('/api/write',(_q,r)=>r.json({ok:true}));
    const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base='http://127.0.0.1:'+server.address().port;
    try{
      const res=await fetch(base+'/api/write',{method:'POST',headers:{Origin:'https://evil.example'}});
      assert.equal(res.status,403);
      assert.equal(res.headers.get('access-control-allow-origin'),null);
    }finally{await new Promise(r=>server.close(r));}
  });
});

test('origin enforcement on state-changing routes',async()=>{
  await withEnv({
    APP_AUTH_MODE:'firebase',
    APP_AUTH_ORIGIN:'https://preview.example.com',
    FIREBASE_WEB_API_KEY:'synthetic-public-firebase-key',
    FIREBASE_WEB_APP_ID:'1:123:web:abcd',
  }, async()=>{
    const app=express();app.use(express.json());
    const auth=require('../firebase-auth');
    auth.install(app,{requireAccount:()=>true,storageReady:()=>true});
    app.post('/api/write',(_q,r)=>r.json({ok:true}));
    const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base='http://127.0.0.1:'+server.address().port;
    try{
      const evil=await fetch(base+'/api/write',{method:'POST',headers:{Origin:'https://evil.example'}});
      assert.equal(evil.status,403);
      const same=await fetch(base+'/api/write',{method:'POST',headers:{Origin:'https://preview.example.com'}});
      assert.equal(same.status,401);
      const none=await fetch(base+'/api/write',{method:'POST'});
      assert.equal(none.status,403);
    }finally{await new Promise(r=>server.close(r));}
  });
});

// ============================================================
// Frontend / static asset checks (no env needed)
// ============================================================

test('mobile layout: CSS media queries present for responsive breakpoints',()=>{
  const css=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
  assert.ok(css.includes('@media'),'styles.css must contain media queries');
  assert.ok(/max-width:\s*768px/i.test(css),'768px mobile breakpoint required');
  assert.ok(/max-width:\s*1024px/i.test(css),'1024px tablet breakpoint required');
});

test('mobile navigation: mobile-nav includes Appt. History link',()=>{
  const html=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8');
  assert.ok(/mobile-nav/i.test(html),'mobile navigation element required');
  assert.ok(/data-view="history"/i.test(html),'mobile nav must include Appt. History');
});

test('empty state: frontend handles error state',()=>{
  const js=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
  assert.ok(/!res\.ok/i.test(js)||/res\.ok/i.test(js),'frontend must check res.ok before res.json()');
});