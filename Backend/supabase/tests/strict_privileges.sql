-- Loaded after mock_supabase.sql: the default privileges of the live project (created in December 2026). No API role
-- may run a new function, or read and write a new table, until a migration grants it.
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public grant references, trigger, truncate on tables to anon, authenticated, service_role;
alter default privileges revoke execute on functions from public;
