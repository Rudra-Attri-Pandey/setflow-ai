-- Review only. Do NOT apply to production without explicit owner approval.
-- New empty owner-isolated tables for Firebase Auth Wave 2; no legacy data copy.
-- Note: live Supabase project vztzeadjnjjqwmvghvpd already contains these 6 tables
-- and 24 RLS policies from migration 20261220145910. This proposal is kept idempotent
-- and syntactically valid for fresh environments and independent review.
--
-- Identity mapping (matches live Firebase Auth project `void-reformer-auth`):
--   iss  = 'https://securetoken.google.com/void-reformer-auth'
--   aud  = 'void-reformer-auth'
--   firebase.sign_in_provider = 'google.com'
--   email_verified = 'true'
--   sub  = owner_id
-- Roles: policies apply TO anon, authenticated because Firebase third-party JWTs
-- do not carry a Postgres `role` claim (PostgREST maps them through anon/authenticated).
-- All auth.jwt() calls are wrapped in (SELECT ...) to avoid auth_rls_initplan overhead.

begin;

-- 1. setflow_leads_firebase_accounts (id is uuid in live schema)
create table if not exists public.setflow_leads_firebase_accounts (
  like public.setflow_leads including defaults including constraints including indexes
);
alter table public.setflow_leads_firebase_accounts
  add column if not exists owner_id text not null default (auth.jwt()->>'sub');
alter table public.setflow_leads_firebase_accounts enable row level security;
alter table public.setflow_leads_firebase_accounts force row level security;
revoke all on public.setflow_leads_firebase_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.setflow_leads_firebase_accounts to anon, authenticated;

-- 2. setflow_chat_history_firebase_accounts (lead_id is uuid in live schema)
create table if not exists public.setflow_chat_history_firebase_accounts (
  like public.setflow_chat_history including defaults including constraints including indexes
);
alter table public.setflow_chat_history_firebase_accounts
  add column if not exists owner_id text not null default (auth.jwt()->>'sub');
alter table public.setflow_chat_history_firebase_accounts enable row level security;
alter table public.setflow_chat_history_firebase_accounts force row level security;
revoke all on public.setflow_chat_history_firebase_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.setflow_chat_history_firebase_accounts to anon, authenticated;

-- 3. setflow_config_firebase_accounts (composite PK covers owner_id leftmost prefix)
create table if not exists public.setflow_config_firebase_accounts (
  key text not null,
  value text not null,
  owner_id text not null default (auth.jwt()->>'sub'),
  primary key (owner_id, key)
);
alter table public.setflow_config_firebase_accounts enable row level security;
alter table public.setflow_config_firebase_accounts force row level security;
revoke all on public.setflow_config_firebase_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.setflow_config_firebase_accounts to anon, authenticated;

-- 4. setflow_webhook_events_firebase_accounts (matched_lead_id is uuid, nullable, in live schema)
create table if not exists public.setflow_webhook_events_firebase_accounts (
  like public.setflow_webhook_events including defaults including constraints including indexes
);
alter table public.setflow_webhook_events_firebase_accounts
  add column if not exists owner_id text not null default (auth.jwt()->>'sub');
alter table public.setflow_webhook_events_firebase_accounts enable row level security;
alter table public.setflow_webhook_events_firebase_accounts force row level security;
revoke all on public.setflow_webhook_events_firebase_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.setflow_webhook_events_firebase_accounts to anon, authenticated;

-- Ownership length CHECK constraints (no subqueries; matches wave-1 tables)
-- plus composite UNIQUE and composite FKs (idempotent DO blocks because Postgres
-- does not support ADD CONSTRAINT IF NOT EXISTS).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.setflow_leads_firebase_accounts'::regclass
      and conname = 'setflow_leads_firebase_accounts_owner_id_len_chk'
  ) then
    alter table public.setflow_leads_firebase_accounts
      add constraint setflow_leads_firebase_accounts_owner_id_len_chk
      check (length(owner_id) between 1 and 128);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.setflow_chat_history_firebase_accounts'::regclass
      and conname = 'setflow_chat_history_firebase_accounts_owner_id_len_chk'
  ) then
    alter table public.setflow_chat_history_firebase_accounts
      add constraint setflow_chat_history_firebase_accounts_owner_id_len_chk
      check (length(owner_id) between 1 and 128);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.setflow_config_firebase_accounts'::regclass
      and conname = 'setflow_config_firebase_accounts_owner_id_len_chk'
  ) then
    alter table public.setflow_config_firebase_accounts
      add constraint setflow_config_firebase_accounts_owner_id_len_chk
      check (length(owner_id) between 1 and 128);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.setflow_webhook_events_firebase_accounts'::regclass
      and conname = 'setflow_webhook_events_firebase_accounts_owner_id_len_chk'
  ) then
    alter table public.setflow_webhook_events_firebase_accounts
      add constraint setflow_webhook_events_firebase_accounts_owner_id_len_chk
      check (length(owner_id) between 1 and 128);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.setflow_leads_firebase_accounts'::regclass
      and conname = 'setflow_leads_firebase_accounts_owner_id_id_key'
  ) then
    alter table public.setflow_leads_firebase_accounts
      add constraint setflow_leads_firebase_accounts_owner_id_id_key
      unique (owner_id, id);
  end if;

  -- setflow_chat_history_firebase_accounts.lead_id is uuid; setflow_leads_firebase_accounts.id is uuid (types match)
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.setflow_chat_history_firebase_accounts'::regclass
      and conname = 'setflow_chat_history_firebase_accounts_owner_id_lead_id_fkey'
  ) then
    alter table public.setflow_chat_history_firebase_accounts
      add constraint setflow_chat_history_firebase_accounts_owner_id_lead_id_fkey
      foreign key (owner_id, lead_id)
      references public.setflow_leads_firebase_accounts (owner_id, id)
      on delete cascade;
  end if;

  -- setflow_webhook_events_firebase_accounts.matched_lead_id is uuid (nullable);
  -- setflow_leads_firebase_accounts.id is uuid (types match).
  -- ON DELETE CASCADE preserves owner_id NOT NULL across all PostgreSQL versions.
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.setflow_webhook_events_firebase_accounts'::regclass
      and conname = 'setflow_webhook_events_firebase_accounts_owner_id_matched_lead_id_fkey'
  ) then
    alter table public.setflow_webhook_events_firebase_accounts
      add constraint setflow_webhook_events_firebase_accounts_owner_id_matched_lead_id_fkey
      foreign key (owner_id, matched_lead_id)
      references public.setflow_leads_firebase_accounts (owner_id, id)
      on delete cascade;
  end if;
end $$;

-- Named idempotent indexes covering both owner_id (leftmost prefix) and composite FKs.
-- No separate owner_id index needed on setflow_leads_firebase_accounts (UNIQUE(owner_id, id))
-- or setflow_config_firebase_accounts (PRIMARY KEY(owner_id, key)).
create index if not exists idx_setflow_chat_history_fa_owner_lead
  on public.setflow_chat_history_firebase_accounts (owner_id, lead_id);
create index if not exists idx_setflow_webhook_events_fa_owner_lead
  on public.setflow_webhook_events_firebase_accounts (owner_id, matched_lead_id);

-- Idempotent owner-isolation RLS policies for all 4 tables (SELECT, INSERT, UPDATE, DELETE)
do $$
declare
  tbl text;
  pred text :=
    '(((select (auth.jwt() ->> ''iss''::text)) = ''https://securetoken.google.com/void-reformer-auth''::text) '
    || 'and ((select (auth.jwt() ->> ''aud''::text)) = ''void-reformer-auth''::text) '
    || 'and ((select ((auth.jwt() -> ''firebase''::text) ->> ''sign_in_provider''::text)) = ''google.com''::text) '
    || 'and ((select (auth.jwt() ->> ''email_verified''::text)) = ''true''::text) '
    || 'and ((select (auth.jwt() ->> ''sub''::text)) = owner_id))';
begin
  foreach tbl in array array[
    'setflow_leads_firebase_accounts',
    'setflow_chat_history_firebase_accounts',
    'setflow_config_firebase_accounts',
    'setflow_webhook_events_firebase_accounts'
  ] loop
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = tbl and policyname = 'owner_select'
    ) then
      execute format('create policy owner_select on public.%I for select to anon, authenticated using (%s)', tbl, pred);
    end if;

    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = tbl and policyname = 'owner_insert'
    ) then
      execute format('create policy owner_insert on public.%I for insert to anon, authenticated with check (%s)', tbl, pred);
    end if;

    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = tbl and policyname = 'owner_update'
    ) then
      execute format('create policy owner_update on public.%I for update to anon, authenticated using (%s) with check (%s)', tbl, pred, pred);
    end if;

    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = tbl and policyname = 'owner_delete'
    ) then
      execute format('create policy owner_delete on public.%I for delete to anon, authenticated using (%s)', tbl, pred);
    end if;
  end loop;
end $$;

commit;
