'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
process.env.APP_AUTH_MODE='firebase';
process.env.APP_AUTH_ORIGIN='https://preview.example.com';
process.env.FIREBASE_WEB_API_KEY='synthetic-public-firebase-key';
process.env.FIREBASE_WEB_APP_ID='1:123:web:abcd';
const auth=require('../firebase-auth');
test('public routes stay public; protected routes require verified account and exact origin',async()=>{
 const app=express();app.use(express.json());
 auth.install(app,{requireAccount:r=>r.path==='/api/private'});
 app.get('/api/public',(_q,r)=>r.json({ok:true}));
 app.post('/api/private',(_q,r)=>r.json({ok:true}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const base='http://127.0.0.1:'+server.address().port;
 try{
  assert.equal((await fetch(base+'/api/public')).status,200);
  const info=await fetch(base+'/auth/session');assert.equal(info.headers.get('cache-control'),'no-store');assert.deepEqual(await info.json(),{mode:'firebase',signedIn:false});
  assert.equal((await fetch(base+'/auth/login')).status,200);
  const req=(path,origin,body,cookie)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body||{})});
  assert.equal((await req('/api/private','https://evil.example')).status,403);
  assert.equal((await req('/api/private','https://preview.example.com')).status,401);
  assert.equal((await req('/api/private','https://preview.example.com',{},'__Host-vr-session=not-a-token')).status,401);
  assert.equal((await req('/auth/firebase/session','https://evil.example',{token:'fake'})).status,403);
  assert.equal((await req('/auth/firebase/session','https://preview.example.com',{token:'fake'})).status,401);
  const logout=await req('/auth/logout','https://preview.example.com');assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/HttpOnly/);assert.match(logout.headers.get('set-cookie'),/Secure/);
 }finally{await new Promise(r=>server.close(r));}
});
