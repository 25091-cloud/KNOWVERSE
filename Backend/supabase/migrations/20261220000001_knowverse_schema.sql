-- KNOWVERSE schema: player profiles, adventures, missions, progress, achievements.
-- Clients read their own rows through RLS; every write that affects rewards goes through the
-- SECURITY DEFINER functions in the next migration, which re-grade answers on the server.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  username      text not null default '' check (char_length(username) <= 24),
  avatar        text not null default '' check (char_length(avatar) <= 32),
  total_xp      bigint not null default 0 check (total_xp >= 0),
  coins         bigint not null default 0 check (coins >= 0),
  player_level  integer not null default 1 check (player_level between 1 and 100),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
comment on table public.profiles is 'One row per player. XP, coins and level are only changed by server functions.';

-- ---------------------------------------------------------------- adventures
create table public.adventures (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid references auth.users (id) on delete cascade, -- null for built-in adventures
  title           text not null check (char_length(title) between 1 and 120),
  subject         text not null check (char_length(subject) between 1 and 160),
  difficulty      text not null default 'Medium',
  language        text not null default 'English',
  adventure_data  jsonb not null,
  is_public       boolean not null default false,
  created_at      timestamptz not null default now()
);
create index adventures_user_created_idx on public.adventures (user_id, created_at desc);
comment on table public.adventures is 'Validated adventure JSON (data only, never executed). Inserted by the generate-adventure Edge Function.';

-- ---------------------------------------------------------------- missions
create table public.missions (
  id            uuid primary key default gen_random_uuid(),
  adventure_id  uuid not null references public.adventures (id) on delete cascade,
  mission_key   text not null,             -- L{levelId}-M{missionId} or L{levelId}-FINAL (matches the game)
  level_index   integer not null check (level_index >= 0),
  level_id      integer not null,
  is_final      boolean not null default false,
  title         text not null,
  mission_data  jsonb not null,            -- includes questions with correctAnswerIndex for server grading
  unique (adventure_id, mission_key)
);
create index missions_adventure_level_idx on public.missions (adventure_id, level_index);

-- ---------------------------------------------------------------- player progress (best result per mission)
create table public.player_progress (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  adventure_id  uuid not null references public.adventures (id) on delete cascade,
  mission_id    uuid not null references public.missions (id) on delete cascade,
  mission_key   text not null,
  completed     boolean not null default false, -- passed at least once
  score         integer not null default 0,     -- best number of correct answers
  total         integer not null default 0,
  xp_earned     integer not null default 0,     -- best attempt XP = XP awarded in total for this mission
  coins_earned  integer not null default 0,
  attempts      integer not null default 0,
  updated_at    timestamptz not null default now(),
  unique (user_id, mission_id)
);
create index player_progress_user_adventure_idx on public.player_progress (user_id, adventure_id);

-- ---------------------------------------------------------------- achievements
create table public.achievements (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  achievement_type  text not null,
  unlocked_at       timestamptz not null default now(),
  unique (user_id, achievement_type)
);

-- ---------------------------------------------------------------- supporting tables
-- Every graded attempt (idempotent by client attempt id). Feeds daily challenges, streaks and achievements.
create table public.mission_attempts (
  user_id        uuid not null references auth.users (id) on delete cascade,
  attempt_id     text not null check (char_length(attempt_id) between 1 and 64),
  adventure_id   uuid not null references public.adventures (id) on delete cascade,
  mission_key    text not null,
  answers        integer[] not null,
  correct        integer not null,
  total          integer not null,
  passed         boolean not null,
  perfect        boolean not null,
  xp_attempt     integer not null,
  coins_attempt  integer not null,
  xp_awarded     integer not null,
  coins_awarded  integer not null,
  played_at      timestamptz not null,
  created_at     timestamptz not null default now(),
  primary key (user_id, attempt_id)
);
create index mission_attempts_user_played_idx on public.mission_attempts (user_id, played_at);

-- One-time rewards: daily:YYYY-MM-DD and chest:<id>.
create table public.reward_claims (
  user_id     uuid not null references auth.users (id) on delete cascade,
  reward_key  text not null,
  xp          integer not null default 0,
  coins       integer not null default 0,
  claimed_at  timestamptz not null default now(),
  primary key (user_id, reward_key)
);

-- AI generation sessions (outline -> levels -> finalize), also used for the daily rate limit.
create table public.adventure_generations (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references auth.users (id) on delete cascade,
  request              jsonb not null,
  outline              jsonb,
  status               text not null default 'outlining'
                       check (status in ('outlining', 'writing', 'finalized', 'failed')),
  counts_toward_limit  boolean not null default true,
  error                text,
  adventure_id         uuid references public.adventures (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index adventure_generations_user_created_idx on public.adventure_generations (user_id, created_at desc);

create table public.adventure_generation_levels (
  generation_id  uuid not null references public.adventure_generations (id) on delete cascade,
  level_index    integer not null check (level_index between 0 and 19),
  level          jsonb not null,
  created_at     timestamptz not null default now(),
  primary key (generation_id, level_index)
);

-- ---------------------------------------------------------------- row level security
alter table public.profiles enable row level security;
alter table public.adventures enable row level security;
alter table public.missions enable row level security;
alter table public.player_progress enable row level security;
alter table public.achievements enable row level security;
alter table public.mission_attempts enable row level security;
alter table public.reward_claims enable row level security;
alter table public.adventure_generations enable row level security;
alter table public.adventure_generation_levels enable row level security;

create policy "profiles: read own" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy "profiles: update own" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "adventures: read own or public" on public.adventures
  for select to authenticated using (is_public or (select auth.uid()) = user_id);
create policy "adventures: delete own" on public.adventures
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "missions: read if adventure readable" on public.missions
  for select to authenticated using (
    exists (select 1 from public.adventures a
            where a.id = adventure_id and (a.is_public or a.user_id = (select auth.uid()))));

create policy "progress: read own" on public.player_progress
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "achievements: read own" on public.achievements
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "attempts: read own" on public.mission_attempts
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "claims: read own" on public.reward_claims
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "generations: read own" on public.adventure_generations
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "generation levels: read own" on public.adventure_generation_levels
  for select to authenticated using (
    exists (select 1 from public.adventure_generations g
            where g.id = generation_id and g.user_id = (select auth.uid())));

-- ---------------------------------------------------------------- privileges
-- Supabase grants everything to anon/authenticated by default; narrow it down to exactly what the game uses.
revoke all on table public.profiles, public.adventures, public.missions, public.player_progress,
  public.achievements, public.mission_attempts, public.reward_claims,
  public.adventure_generations, public.adventure_generation_levels from anon, authenticated;

grant select on table public.profiles, public.adventures, public.missions, public.player_progress,
  public.achievements, public.mission_attempts, public.reward_claims,
  public.adventure_generations, public.adventure_generation_levels to authenticated;
grant update (username, avatar) on table public.profiles to authenticated; -- XP / coins / level are server-only
grant delete on table public.adventures to authenticated;                 -- RLS: own adventures only

-- ---------------------------------------------------------------- triggers
create or replace function public.kv_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.kv_touch_updated_at();
create trigger adventure_generations_touch before update on public.adventure_generations
  for each row execute function public.kv_touch_updated_at();

-- Keep usernames tidy whatever the client sends.
create or replace function public.kv_clean_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.username := left(btrim(regexp_replace(coalesce(new.username, ''), '[[:cntrl:]]', '', 'g')), 24);
  new.avatar := left(btrim(coalesce(new.avatar, '')), 32);
  return new;
end;
$$;

create trigger profiles_clean before insert or update of username, avatar on public.profiles
  for each row execute function public.kv_clean_profile();

-- Create the profile when an account (including an anonymous guest) is created.
create or replace function public.kv_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'username', ''), 24))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created_knowverse
  after insert on auth.users
  for each row execute function public.kv_handle_new_user();

revoke execute on function public.kv_touch_updated_at(), public.kv_clean_profile(), public.kv_handle_new_user()
  from public, anon, authenticated;
