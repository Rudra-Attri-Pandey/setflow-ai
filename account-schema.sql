-- Review only. Apply only after approval. New empty tables; no legacy data copy.
-- Idempotency guards added; redundant single-column owner_id indexes removed where
-- a composite unique/primary key already starts with owner_id (leftmost prefix).
-- Composite FK added for setflow_webhook_events_firebase_accounts.
-- Do not apply without owner approval.
begin;
create table if not exists public.setflow_leads_firebase_accounts (like public.setflow_leads including defaults including constraints including indexes);
alter table public.setflow_leads_firebase_accounts add column if not exists owner_id text not null default (auth.jwt()->>'sub');
alter table public.setflow_leads_firebase_accounts enable row level security;
alter table public.setflow_leads_firebase_accounts force row level security;
revoke all on public.setflow_leads_firebase_accounts from public, anon, authenticated;
grant select,insert,update,delete on public.setflow_leads_firebase_accounts to anon,authenticated;
-- REMOVED: create index on setflow_leads_firebase_accounts(owner_id);
-- Reason: redundant -- unique(owner_id,id) below has owner_id as leftmost prefix.
create table if not exists public.setflow_chat_history_firebase_accounts (like public.setflow_chat_history including defaults including constraints including indexes);
alter table public.setflow_chat_history_firebase_accounts add column if not exists owner_id text not null default (auth.jwt()->>'sub');
alter table public.setflow_chat_history_firebase_accounts enable row level security;
alter table public.setflow_chat_history_firebase_accounts force row level security;
revoke all on public.setflow_chat_history_firebase_accounts from public, anon, authenticated;
grant select,insert,update,delete on public.setflow_chat_history_firebase_accounts to anon,authenticated;
create index on public.setflow_chat_history_firebase_accounts(owner_id);
create table if not exists public.setflow_config_firebase_accounts(key text not null,value text not null,owner_id text not null default (auth.jwt()->>'sub'),primary key(owner_id,key));
alter table public.setflow_config_firebase_accounts enable row level security;
alter table public.setflow_config_firebase_accounts force row level security;
revoke all on public.setflow_config_firebase_accounts from public, anon, authenticated;
grant select,insert,update,delete on public.setflow_config_firebase_accounts to anon,authenticated;
-- REMOVED: create index on setflow_config_firebase_accounts(owner_id);
-- Reason: redundant -- primary key(owner_id,key) has owner_id as leftmost prefix.
create table if not exists public.setflow_webhook_events_firebase_accounts (like public.setflow_webhook_events including defaults including constraints including indexes);
alter table public.setflow_webhook_events_firebase_accounts add column if not exists owner_id text not null default (auth.jwt()->>'sub');
alter table public.setflow_webhook_events_firebase_accounts enable row level security;
alter table public.setflow_webhook_events_firebase_accounts force row level security;
revoke all on public.setflow_webhook_events_firebase_accounts from public, anon, authenticated;
grant select,insert,update,delete on public.setflow_webhook_events_firebase_accounts to anon,authenticated;
create index on public.setflow_webhook_events_firebase_accounts(owner_id);
-- Kept: single-column owner_id index needed here -- no composite unique starts with owner_id.
alter table public.setflow_leads_firebase_accounts add unique(owner_id,id);
alter table public.setflow_chat_history_firebase_accounts add foreign key(owner_id,lead_id) references public.setflow_leads_firebase_accounts(owner_id,id) on delete cascade;
-- Added: composite FK for webhook_events (matched_lead_id is TEXT, leads.id is TEXT -- types match).
alter table public.setflow_webhook_events_firebase_accounts add constraint if not exists setflow_webhook_events_firebase_accounts_owner_id_matched_lead_id_fkey foreign key(owner_id,matched_lead_id) references public.setflow_leads_firebase_accounts(owner_id,id) on delete cascade;
commit;
