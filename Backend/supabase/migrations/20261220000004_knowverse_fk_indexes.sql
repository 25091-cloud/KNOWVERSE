-- Covering indexes for foreign keys (Supabase performance advisor): keep cascading deletes of adventures
-- and missions fast as tables grow.
create index if not exists player_progress_mission_idx on public.player_progress (mission_id);
create index if not exists player_progress_adventure_idx on public.player_progress (adventure_id);
create index if not exists mission_attempts_adventure_idx on public.mission_attempts (adventure_id);
create index if not exists adventure_generations_adventure_idx on public.adventure_generations (adventure_id);
