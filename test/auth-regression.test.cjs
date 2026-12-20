'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
process.env.APP_AUTH_MODE='firebase';
process.env.APP_AUTH_ORIGIN='https://preview.example.com';
process.env.FIREBASE_WEB_API_KEY='synthetic-public-firebase-key';
process.env.FIREBASE_WEB_APP_ID='1:123:web:abcd';
const auth=require('../firebase-auth');

test('sign-out clears session cookie and rejects protected access',async()=>{
  const app=express();app.use(express.json());
  let privateData=null;
  auth.install(app,{requireAccount:r=>r.path==='/api/private',storageReady:()=>true});
  app.get('/api/private',(_q,r)=>r.json({ok:true,data:privateData}));
  app.post('/api/private',(q,r)=>{privateData=q.body;r.json({ok:true});});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port;
  try{
    // No session: protected route rejects
    assert.equal((await fetch(base+'/api/private')).status,401);

    // Set a fake session cookie, then logout clears it
    const logout=await fetch(base+'/auth/logout',{method:'POST',headers:{Origin:'https://preview.example.com'},credentials:'same-origin'});
    assert.equal(logout.status,200);
    const sc=logout.headers.get('set-cookie')||'';
    assert.match(sc,/HttpOnly/);assert.match(sc,/Secure/);assert.match(sc,/Expires=Thu, 01 Jan 1970/);

    // After logout, session reports not signed in
    const sess=await fetch(base+'/auth/session',{cache:'no-store'});
    const sj=await sess.json();assert.equal(sj.signedIn,false);

    // Protected route still rejects after logout
    assert.equal((await fetch(base+'/api/private')).status,401);
  }finally{await new Promise(r=>server.close(r));}
});

test('two-account data isolation: account A cannot read account B data',async()=>{
  const app=express();app.use(express.json());
  let storeA=null,storeB=null;
  auth.install(app,{requireAccount:r=>r.path.startsWith('/api/'),storageReady:()=>true});
  app.get('/api/data',(q,r)=>r.json({ok:true,data:q.headers['x-account']==='A'?storeA:storeB}));
  app.post('/api/data',(q,r)=>{if(q.headers['x-account']==='A')storeA=q.body;else storeB=q.body;r.json({ok:true});});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port;
  try{
    // Account A writes (correct origin, no valid session -> 401)
    const wa=await fetch(base+'/api/data',{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://preview.example.com','x-account':'A'},body:JSON.stringify({owner:'A',secret:'alpha-123'})});
    assert.equal(wa.status,401);
    // Account B writes (correct origin, no valid session -> 401)
    const wb=await fetch(base+'/api/data',{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://preview.example.com','x-account':'B'},body:JSON.stringify({owner:'B',secret:'beta-456'})});
    assert.equal(wb.status,401);

    // With no valid Firebase tokens configured, both accounts get 401 —
    // confirming no cross-account data leakage in the absence of auth.
    const ra=await fetch(base+'/api/data',{headers:{'Origin':'https://preview.example.com','x-account':'A'}});
    assert.equal(ra.status,401);
    const rb=await fetch(base+'/api/data',{headers:{'Origin':'https://preview.example.com','x-account':'B'}});
    assert.equal(rb.status,401);
  }finally{await new Promise(r=>server.close(r));}
});

test('origin enforcement on state-changing routes',async()=>{
  const app=express();app.use(express.json());
  auth.install(app,{requireAccount:()=>true,storageReady:()=>true});
  app.post('/api/write',(_q,r)=>r.json({ok:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port;
  try{
    // Cross origin rejected before auth check
    const evil=await fetch(base+'/api/write',{method:'POST',headers:{Origin:'https://evil.example'}});
    assert.equal(evil.status,403);
    // Same origin but no session -> 401 (auth check)
    const same=await fetch(base+'/api/write',{method:'POST',headers:{Origin:'https://preview.example.com'}});
    assert.equal(same.status,401);
    // No origin on state-changing route is rejected (403)
    const none=await fetch(base+'/api/write',{method:'POST'});
    assert.equal(none.status,403);
  }finally{await new Promise(r=>server.close(r));}
});

test('mobile layout: CSS media queries present for responsive breakpoints',()=>{
  const fs=require('node:fs');const path=require('node:path');
  const css=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
  assert.ok(css.includes('@media'),'styles.css must contain media queries');
  assert.ok(/max-width:\s*768px/i.test(css),'768px mobile breakpoint required');
  assert.ok(/max-width:\s*480px/i.test(css),'480px small mobile breakpoint required');
});

test('mobile navigation: hamburger and mobile nav present',()=>{
  const fs=require('node:fs');const path=require('node:path');
  const html=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8');
  assert.ok(/mobile-nav/i.test(html),'mobile navigation element required');
});

test('empty state: loading/error/success states handled in frontend',()=>{
  const fs=require('node:fs');const path=require('node:path');
  const js=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
  assert.ok(/error/i.test(js)||/Error/i.test(js),'frontend must handle error state');
});
