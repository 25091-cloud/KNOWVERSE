-- KNOWVERSE: table privileges for the generate-adventure Edge Function.
--
-- The function talks to the database with the project's secret (service_role) key. That role
-- bypasses row level security, but it still needs ordinary table privileges, and newer Supabase
-- projects no longer grant those on new tables automatically ("expose new tables to the Data API"
-- is off by default). Grant exactly what functions/generate-adventure/store.ts does:
--   adventure_generations        read the job, save the outline, mark failed / finalized
--   adventure_generation_levels  read and insert (insert ... on conflict do nothing) written levels
--   adventures                   read a stored adventure back when a finalize call is repeated
-- Everything else the function needs goes through SECURITY DEFINER functions
-- (kv_begin_generation, kv_store_adventure, kv_ai_secret).

grant select, update (outline, status, error, counts_toward_limit, adventure_id)
  on table public.adventure_generations to service_role;
grant select, insert on table public.adventure_generation_levels to service_role;
grant select on table public.adventures to service_role;
