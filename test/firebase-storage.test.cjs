'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
process.env.APP_AUTH_MODE='firebase';process.env.SUPABASE_URL='https://example.supabase.co';process.env.SUPABASE_PUBLISHABLE_KEY='sb_publishable_synthetic';process.env.SUPABASE_SERVICE_ROLE_KEY='must-not-be-used';
const sb=require('../supabase');
test('account mode never falls back to local/shared data and requires verified context',async()=>{assert.equal(sb.sbConfigured(),true);assert.equal(sb.storageReady(),true);await assert.rejects(()=>sb.sbList('setflow_leads'),/Account context required/);await assert.rejects(()=>sb.sbList('unexpected_table'),/Unexpected account table/);});
