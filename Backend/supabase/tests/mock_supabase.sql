-- Minimal stand-in for the parts of a Supabase database the KNOWVERSE migrations rely on,
-- so they can be tested on a plain PostgreSQL server (see run_sql_tests.py).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant anon, authenticated, service_role to current_user;

create schema auth;
create schema extensions;
create schema vault;

-- Vault stand-in: the real view decrypts vault.secrets; here the value is stored as is.
create table vault.decrypted_secrets (
  id uuid primary key default gen_random_uuid(),
  name text unique,
  decrypted_secret text,
  updated_at timestamptz not null default now()
);
grant usage on schema auth, extensions, public to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  is_anonymous boolean not null default false
);

create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid;
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Supabase's default privileges. Older projects give the API roles everything on new tables (RLS then
-- restricts rows), which the schema migration narrows for anon/authenticated. Newer projects do not
-- expose new tables to the Data API, so service_role only gets references/trigger/truncate: mirror
-- that stricter case so the explicit grants in migration 0006 are what the Edge Function relies on.
-- strict_privileges.sql narrows this further, to the rights of the live project; run_sql_tests.py tests both.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant references, trigger, truncate on tables to service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- Realtime stand-in: private channel authorization and server-sent broadcasts (supabase/realtime).
create schema realtime;
grant usage on schema realtime to anon, authenticated, service_role;
create table realtime.messages (
  id bigint generated always as identity primary key,
  topic text not null,
  extension text not null,
  payload jsonb,
  event text,
  private boolean default false,
  inserted_at timestamp not null default now()
);
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to authenticated;
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql security definer as $$
  insert into realtime.messages (topic, extension, payload, event, private) values (topic, 'broadcast', payload, event, private)
$$;
grant execute on function realtime.topic(), realtime.send(jsonb, text, text, boolean) to anon, authenticated, service_role;
