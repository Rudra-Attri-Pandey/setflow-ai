'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const { verifyIdToken } = require('./firebase-token');
const context = new AsyncLocalStorage();
const projectId = 'void-reformer-auth';
const authDomain = projectId + '.firebaseapp.com';
const mode = process.env.APP_AUTH_MODE || '';
const enabled = mode === 'firebase';
const origin = (process.env.APP_AUTH_ORIGIN || '').replace(/\/$/, '');
const config = {projectId,authDomain,apiKey:process.env.FIREBASE_WEB_API_KEY||'',appId:process.env.FIREBASE_WEB_APP_ID||''};
const cookieName = '__Host-vr-session';
const options = {httpOnly:true,secure:true,sameSite:'lax',path:'/'};
function httpsOrigin(v) {try {const u=new URL(v);return u.origin===v&&u.protocol==='https:';} catch{return false;}}
const configured = enabled && httpsOrigin(origin) && /^[A-Za-z0-9_-]{20,100}$/.test(config.apiKey) && /^1:[0-9]+:web:[a-f0-9]+$/.test(config.appId);
function readCookie(req) {
  for(const v of String(req.headers.cookie||'').split(';')){
    const i=v.indexOf('='); if(i<0||v.slice(0,i).trim()!==cookieName)continue;
    try{return decodeURIComponent(v.slice(i+1));}catch{return '';}
  }return '';
}
async function verified(req){const token=readCookie(req);return token&&configured?verifyIdToken(token,projectId):null;}
function credentials(){const user=context.getStore();if(!user)throw new Error('Account context required');return user;}
const loginPage = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Void Reformer sign-in</title><body><main><h1>Sign in with Google</h1><p>Use your Google account. Access your own workspace and records.</p><button id="google" disabled>Continue with Google</button><p id="status" role="status">Loading sign-in…</p></main><script type="module" src="/auth/firebase/client.js"></script></body></html>';
const loginClient = "import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';\nimport {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';\nconst button=document.getElementById('google'), status=document.getElementById('status');\ntry {\n  const cfg=await fetch('/auth/firebase/config',{cache:'no-store'});\n  if(!cfg.ok) throw new Error();\n  const auth=initializeAuth(initializeApp(await cfg.json()),{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});\n  button.disabled=false; status.textContent='';\n  button.addEventListener('click',async()=>{\n    button.disabled=true; status.textContent='Signing in…';\n    try {\n      const result=await signInWithPopup(auth,new GoogleAuthProvider());\n      const token=await result.user.getIdToken();\n      const res=await fetch('/auth/firebase/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),credentials:'same-origin',cache:'no-store'});\n      if(!res.ok) throw new Error();\n      location.replace('/');\n    } catch { status.textContent='Sign-in did not complete. Please retry.'; button.disabled=false; try {await signOut(auth);} catch {} }\n  });\n} catch { status.textContent='Sign-in service unavailable. Please try again later.'; }\n";
const accountClient = `(()=>{const area=document.getElementById('vr-account');if(!area)return;const button=area.querySelector('button'),status=area.querySelector('[role=status]');fetch('/auth/session',{cache:'no-store'}).then(async r=>{if(!r.ok)throw Error();return r.json()}).then(s=>{if(s.mode!=='firebase')return;area.hidden=false;button.textContent=s.signedIn?'Sign out':'Sign in with Google';status.textContent=s.signedIn?'Signed in':'Guest access';button.addEventListener('click',async()=>{if(!s.signedIn){location.assign('/auth/login');return;}button.disabled=true;try{const r=await fetch('/auth/logout',{method:'POST',credentials:'same-origin'});if(!r.ok)throw Error();try{const{initializeApp}=await import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js');const{initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,signOut}=await import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js');const cfg=await fetch('/auth/firebase/config',{cache:'no-store'});if(cfg.ok){const auth=initializeAuth(initializeApp(await cfg.json()),{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});await signOut(auth);}}catch{}location.replace('/');}catch{status.textContent='Sign-out failed. Try again.';button.disabled=false;}});}).catch(()=>{});})();`;
function install(app,{requireAccount=()=>false,storageReady=()=>true}={}){
  app.use('/auth',(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
  app.get('/auth/account.js',(_req,res)=>res.type('application/javascript').send(accountClient));
  app.get('/auth/session',async(req,res)=>{if(!enabled)return res.json({mode:'disabled',signedIn:false});if(!configured)return res.status(503).json({mode:'firebase',signedIn:false});try{return res.json({mode:'firebase',signedIn:Boolean(await verified(req))});}catch{return res.status(503).json({mode:'firebase',signedIn:false});}});
  if(!enabled)return;
  app.get('/auth/login',(_req,res)=>{if(!configured)return res.status(503).send('Sign-in unavailable');res.set('Cross-Origin-Opener-Policy','same-origin-allow-popups');res.set('Content-Security-Policy',"default-src 'self'; script-src 'self' https://www.gstatic.com https://apis.google.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://"+authDomain+"; frame-src https://"+authDomain+" https://accounts.google.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");return res.type('html').send(loginPage);});
  app.get('/auth/firebase/config',(_req,res)=>configured?res.json(config):res.sendStatus(503));
  app.get('/auth/firebase/client.js',(_req,res)=>configured?res.type('application/javascript').send(loginClient):res.sendStatus(503));
  app.post('/auth/firebase/session',async(req,res)=>{if(req.headers.origin!==origin)return res.sendStatus(403);if(!configured)return res.sendStatus(503);try{const user=await verifyIdToken(req.body?.token,projectId);if(!user)return res.sendStatus(401);res.cookie(cookieName,user.token,{...options,maxAge:user.expiresIn*1000});return res.json({signedIn:true});}catch{return res.sendStatus(503);}});
  app.post('/auth/logout',(req,res)=>{if(req.headers.origin!==origin)return res.sendStatus(403);res.clearCookie(cookieName,options);return res.json({signedIn:false});});
  app.use(async(req,res,next)=>{
    if(!requireAccount(req))return next();
    res.set('Cache-Control','no-store');
    if(!configured||!storageReady())return res.status(503).json({error:'Account service unavailable'});
    if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin!==origin)return res.status(403).json({error:'Cross-origin request rejected'});
    try{const user=await verified(req);if(!user)return req.path==='/'||req.path==='/index.html'?res.redirect(303,'/auth/login'):res.status(401).json({error:'Sign in with Google to continue.'});
      req.user={id:user.id,name:'Google account'}; context.run(user,next);
    }catch{return res.status(503).json({error:'Sign-in service unavailable'});}
  });
}
module.exports={enabled,configured,credentials,install};
