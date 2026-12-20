-- KNOWVERSE game rules on the server. These mirror Assets/Scripts/Core/Progression (ProgressionRules,
-- LearningRules, AchievementCatalog) and Core/Quests/AdventureProgress exactly; Backend/supabase/tests
-- checks the SQL against the same cases as the C# tests.

-- ---------------------------------------------------------------- pure helpers
create or replace function public.kv_cumulative_xp(p_level integer)
returns bigint
language sql immutable parallel safe
set search_path = ''
as $$
  select 100::bigint * (greatest(1, p_level) - 1) + 25::bigint * (greatest(1, p_level) - 1) * (greatest(1, p_level) - 2);
$$;

create or replace function public.kv_level_from_xp(p_xp bigint)
returns integer
language plpgsql immutable parallel safe
set search_path = ''
as $$
declare
  lvl integer := 1;
begin
  while lvl < 100 and p_xp >= public.kv_cumulative_xp(lvl + 1) loop
    lvl := lvl + 1;
  end loop;
  return lvl;
end;
$$;

-- Pass: 60% for missions, 70% for final challenges (integer form, identical to C# IsPassed).
create or replace function public.kv_is_passed(p_correct integer, p_total integer, p_final boolean)
returns boolean
language sql immutable parallel safe
set search_path = ''
as $$
  select p_total > 0 and p_correct * 10 >= p_total * (case when p_final then 7 else 6 end);
$$;

-- XP for one question: normalised like AdventureValidator, then clamped to 5..50 like AttemptReward.
create or replace function public.kv_question_xp(p_question jsonb)
returns integer
language plpgsql immutable parallel safe
set search_path = ''
as $$
declare
  xp integer;
  difficulty text := lower(coalesce(p_question ->> 'difficulty', 'medium'));
begin
  begin
    xp := (p_question ->> 'xpReward')::integer;
  exception when others then
    xp := null;
  end;
  if xp is null or xp <= 0 then
    xp := case difficulty when 'easy' then 10 when 'hard' then 30 else 20 end;
  end if;
  return least(50, greatest(5, xp));
end;
$$;

-- Daily challenge for a UTC day: same formula as LearningRules.ChallengeFor.
create or replace function public.kv_daily_challenge(p_day date, out challenge_type integer, out target integer)
language sql immutable parallel safe
set search_path = ''
as $$
  select t, case t when 0 then 2 when 1 then 12 else 1 end
  from (select ((((p_day - date '2020-01-01') % 3) + 3) % 3)::integer as t) s;
$$;

-- Region of a level (AdventureProgress.RegionOfLevel). The world has 5 regions.
create or replace function public.kv_region_of_level(p_level_index integer, p_level_count integer, p_region_count integer default 5)
returns integer
language sql immutable parallel safe
set search_path = ''
as $$
  select case
    when p_level_count <= 0 then 0
    when p_level_count <= p_region_count then least(p_level_index, p_region_count - 1)
    else least(p_region_count - 1, (p_level_index * p_region_count) / p_level_count)
  end;
$$;

-- ---------------------------------------------------------------- per-user helpers (server only)
create or replace function public.kv_ensure_profile(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.profiles (id) values (p_user) on conflict (id) do nothing;
$$;

-- Adds XP/coins and recomputes the level. Returns the updated profile row.
create or replace function public.kv_grant(p_user uuid, p_xp integer, p_coins integer)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  prof public.profiles;
begin
  perform public.kv_ensure_profile(p_user);
  update public.profiles
     set total_xp = total_xp + greatest(0, p_xp),
         coins = coins + greatest(0, p_coins),
         player_level = public.kv_level_from_xp(total_xp + greatest(0, p_xp))
   where id = p_user
  returning * into prof;
  return prof;
end;
$$;

-- True when every mission of the level (regular + final) is completed by the user.
create or replace function public.kv_level_complete(p_user uuid, p_adventure uuid, p_level_index integer)
returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.missions m
    left join public.player_progress pp on pp.mission_id = m.id and pp.user_id = p_user
    where m.adventure_id = p_adventure and m.level_index = p_level_index and coalesce(pp.completed, false) = false);
$$;

-- AdventureProgress.IsRegionUnlocked for the last region == every region unlocked (the "explorer" achievement).
create or replace function public.kv_all_regions_unlocked(p_user uuid, p_adventure uuid, p_region_count integer default 5)
returns boolean
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  level_count integer;
  last_region integer := p_region_count - 1;
  hosts_last boolean := false;
  i integer;
begin
  select coalesce(max(level_index) + 1, 0) into level_count from public.missions where adventure_id = p_adventure;
  if level_count = 0 then return false; end if;
  for i in 0 .. level_count - 1 loop
    if public.kv_region_of_level(i, level_count, p_region_count) < last_region then
      if not public.kv_level_complete(p_user, p_adventure, i) then return false; end if;
    else
      hosts_last := true;
    end if;
  end loop;
  if not hosts_last then
    -- A region with no level opens when the whole adventure is complete.
    for i in 0 .. level_count - 1 loop
      if not public.kv_level_complete(p_user, p_adventure, i) then return false; end if;
    end loop;
  end if;
  return true;
end;
$$;

create or replace function public.kv_best_streak(p_user uuid)
returns integer
language sql stable
security definer
set search_path = ''
as $$
  with days as (
    select distinct (played_at at time zone 'UTC')::date as d
    from public.mission_attempts where user_id = p_user and passed),
  grouped as (
    select d - (row_number() over (order by d))::integer as grp from days)
  select coalesce(max(n), 0)::integer from (select count(*) as n from grouped group by grp) runs;
$$;

-- AchievementCatalog conditions, evaluated from the server's own records.
create or replace function public.kv_achievement_earned(p_user uuid, p_type text)
returns boolean
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  completed_count integer;
  prof public.profiles;
begin
  select count(*) into completed_count from public.player_progress where user_id = p_user and completed;
  select * into prof from public.profiles where id = p_user;

  return case p_type
    when 'first_steps' then completed_count >= 1
    when 'scholar_10' then completed_count >= 10
    when 'scholar_50' then completed_count >= 50
    when 'perfect_score' then exists (select 1 from public.mission_attempts where user_id = p_user and perfect)
    when 'challenge_champion' then exists (
      select 1 from public.player_progress where user_id = p_user and completed and mission_key like '%-FINAL')
    when 'quiz_master_100' then coalesce((select sum(correct) from public.mission_attempts where user_id = p_user), 0) >= 100
    when 'level_5' then coalesce(prof.player_level, 1) >= 5
    when 'level_10' then coalesce(prof.player_level, 1) >= 10
    when 'coin_collector' then coalesce(prof.coins, 0) >= 500
    when 'creator' then exists (select 1 from public.adventures where user_id = p_user)
    when 'daily_devotee' then (select count(*) from public.reward_claims where user_id = p_user and reward_key like 'daily:%') >= 5
    when 'streak_3' then public.kv_best_streak(p_user) >= 3
    when 'streak_7' then public.kv_best_streak(p_user) >= 7
    when 'adventurer' then exists (
      select 1 from public.adventures a
      where (a.user_id = p_user or a.is_public)
        and exists (select 1 from public.missions m where m.adventure_id = a.id)
        and not exists (
          select 1 from public.missions m
          left join public.player_progress pp on pp.mission_id = m.id and pp.user_id = p_user
          where m.adventure_id = a.id and coalesce(pp.completed, false) = false))
    when 'explorer' then exists (
      select 1 from (select distinct adventure_id from public.player_progress where user_id = p_user and completed) p
      where public.kv_all_regions_unlocked(p_user, p.adventure_id))
    else false
  end;
end;
$$;

-- ---------------------------------------------------------------- client RPCs

-- Grades a finished mission from the raw answers (original option indices, -1 = unanswered).
-- Idempotent per attempt id; awards only the improvement over the previous best (no XP farming).
create or replace function public.submit_mission_result(
  p_attempt_id text,
  p_adventure_id uuid,
  p_mission_key text,
  p_answers integer[],
  p_played_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  m public.missions;
  v_questions jsonb;
  v_total integer;
  v_correct integer := 0;
  v_xp integer := 0;
  i integer;
  q jsonb;
  ans integer;
  v_passed boolean;
  v_perfect boolean;
  v_coins integer;
  prev public.player_progress;
  dxp integer;
  dcoins integer;
  prof public.profiles;
  v_played timestamptz;
  existing public.mission_attempts;
  li integer;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if p_attempt_id is null or char_length(p_attempt_id) not between 1 and 64 then
    raise exception 'Invalid attempt id' using errcode = '22023';
  end if;

  select * into existing from public.mission_attempts where user_id = uid and attempt_id = p_attempt_id;
  if found then
    select * into prof from public.profiles where id = uid;
    return jsonb_build_object('duplicate', true, 'correct', existing.correct, 'total', existing.total,
      'passed', existing.passed, 'xp_awarded', existing.xp_awarded, 'coins_awarded', existing.coins_awarded,
      'total_xp', prof.total_xp, 'coins', prof.coins, 'player_level', prof.player_level);
  end if;

  select ms.* into m
  from public.missions ms join public.adventures a on a.id = ms.adventure_id
  where ms.adventure_id = p_adventure_id and ms.mission_key = p_mission_key and (a.is_public or a.user_id = uid);
  if not found then
    raise exception 'Unknown mission %', p_mission_key using errcode = '22023';
  end if;

  -- Unlock order is enforced here too: earlier levels must be complete, and a final challenge needs its
  -- level's regular missions. Visiting an area never unlocks anything.
  for li in 0 .. m.level_index - 1 loop
    if not public.kv_level_complete(uid, m.adventure_id, li) then
      raise exception 'Mission % is locked', p_mission_key using errcode = '22023';
    end if;
  end loop;
  if m.is_final and exists (
      select 1 from public.missions ms
      left join public.player_progress pp on pp.mission_id = ms.id and pp.user_id = uid
      where ms.adventure_id = m.adventure_id and ms.level_index = m.level_index and not ms.is_final
        and coalesce(pp.completed, false) = false) then
    raise exception 'Final challenge % is locked', p_mission_key using errcode = '22023';
  end if;

  v_questions := m.mission_data -> 'questions';
  v_total := coalesce(jsonb_array_length(v_questions), 0);
  if v_total = 0 or p_answers is null or coalesce(array_length(p_answers, 1), 0) <> v_total then
    raise exception 'Expected % answers', v_total using errcode = '22023';
  end if;

  for i in 0 .. v_total - 1 loop
    q := v_questions -> i;
    ans := p_answers[i + 1];
    if ans is null or ans < -1 or ans > 3 then
      raise exception 'Invalid answer at %', i using errcode = '22023';
    end if;
    if ans >= 0 and ans = (q ->> 'correctAnswerIndex')::integer then
      v_correct := v_correct + 1;
      v_xp := v_xp + public.kv_question_xp(q);
    end if;
  end loop;

  if m.is_final then v_xp := round(v_xp * 1.5)::integer; end if;
  v_passed := public.kv_is_passed(v_correct, v_total, m.is_final);
  v_perfect := v_correct = v_total;
  if v_perfect then v_xp := v_xp + round(v_xp * 0.2)::integer; end if;
  v_coins := v_correct * 5 + (case when v_passed then 10 else 0 end) + (case when v_perfect then 15 else 0 end);

  insert into public.player_progress (user_id, adventure_id, mission_id, mission_key)
  values (uid, m.adventure_id, m.id, m.mission_key)
  on conflict (user_id, mission_id) do nothing;
  select * into prev from public.player_progress where user_id = uid and mission_id = m.id for update;

  dxp := greatest(0, v_xp - prev.xp_earned);
  dcoins := greatest(0, v_coins - prev.coins_earned);

  update public.player_progress
     set completed = completed or v_passed,
         score = greatest(score, v_correct),
         total = v_total,
         xp_earned = greatest(xp_earned, v_xp),
         coins_earned = greatest(coins_earned, v_coins),
         attempts = attempts + 1,
         updated_at = now()
   where id = prev.id;

  v_played := least(now(), greatest(now() - interval '7 days', coalesce(p_played_at, now())));
  insert into public.mission_attempts (user_id, attempt_id, adventure_id, mission_key, answers, correct, total,
    passed, perfect, xp_attempt, coins_attempt, xp_awarded, coins_awarded, played_at)
  values (uid, p_attempt_id, m.adventure_id, m.mission_key, p_answers, v_correct, v_total,
    v_passed, v_perfect, v_xp, v_coins, dxp, dcoins, v_played);

  prof := public.kv_grant(uid, dxp, dcoins);
  return jsonb_build_object('duplicate', false, 'correct', v_correct, 'total', v_total, 'passed', v_passed, 'perfect', v_perfect,
    'xp', v_xp, 'coins_attempt', v_coins, 'xp_awarded', dxp, 'coins_awarded', dcoins,
    'total_xp', prof.total_xp, 'coins', prof.coins, 'player_level', prof.player_level);
end;
$$;

-- One-time rewards. daily:YYYY-MM-DD is verified against that day's graded attempts; chest:<id> must be a real chest.
create or replace function public.claim_reward(p_reward_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_day date;
  today date := (now() at time zone 'UTC')::date;
  ch record;
  v_value integer;
  reward_xp integer := 0;
  reward_coins integer := 0;
  inserted integer;
  prof public.profiles;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  if p_reward_key ~ '^daily:\d{4}-\d{2}-\d{2}$' then
    begin
      v_day := substring(p_reward_key from 7)::date;
    exception when others then
      raise exception 'Invalid reward key' using errcode = '22023';
    end;
    if v_day > today or v_day < today - 7 then
      raise exception 'Daily challenge % has expired', v_day using errcode = '22023';
    end if;
    select * into ch from public.kv_daily_challenge(v_day);
    select case ch.challenge_type
             when 0 then count(*) filter (where passed)
             when 1 then coalesce(sum(correct), 0)
             else count(*) filter (where perfect)
           end::integer
      into v_value
      from public.mission_attempts
     where user_id = uid and (played_at at time zone 'UTC')::date = v_day;
    if v_value < ch.target then
      raise exception 'Daily challenge not completed (% of %)', v_value, ch.target using errcode = '22023';
    end if;
    reward_xp := 30;
    reward_coins := 50;
  elsif p_reward_key in ('chest:chest_village', 'chest:chest_forest', 'chest:chest_river', 'chest:chest_academy', 'chest:chest_temple') then
    reward_coins := 20;
  else
    raise exception 'Unknown reward %', p_reward_key using errcode = '22023';
  end if;

  insert into public.reward_claims (user_id, reward_key, xp, coins)
  values (uid, p_reward_key, reward_xp, reward_coins)
  on conflict (user_id, reward_key) do nothing;
  get diagnostics inserted = row_count;

  if inserted = 0 then
    select * into prof from public.profiles where id = uid;
    return jsonb_build_object('claimed', false, 'already_claimed', true, 'total_xp', prof.total_xp, 'coins', prof.coins);
  end if;
  prof := public.kv_grant(uid, reward_xp, reward_coins);
  return jsonb_build_object('claimed', true, 'xp', reward_xp, 'coins_awarded', reward_coins,
    'total_xp', prof.total_xp, 'coins', prof.coins, 'player_level', prof.player_level);
end;
$$;

create or replace function public.unlock_achievement(p_type text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  unlocked timestamptz;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  select unlocked_at into unlocked from public.achievements where user_id = uid and achievement_type = p_type;
  if found then
    return jsonb_build_object('granted', true, 'unlocked_at', unlocked, 'already', true);
  end if;
  if not public.kv_achievement_earned(uid, p_type) then
    raise exception 'Achievement % not earned', p_type using errcode = '22023';
  end if;
  insert into public.achievements (user_id, achievement_type) values (uid, p_type)
  on conflict (user_id, achievement_type) do nothing
  returning unlocked_at into unlocked;
  return jsonb_build_object('granted', true, 'unlocked_at', coalesce(unlocked, now()), 'already', false);
end;
$$;

-- Everything the game merges on sync.
create or replace function public.get_my_state()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  prof public.profiles;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  perform public.kv_ensure_profile(uid);
  select * into prof from public.profiles where id = uid;
  return jsonb_build_object(
    'profile', jsonb_build_object('id', prof.id, 'username', prof.username, 'avatar', prof.avatar,
      'total_xp', prof.total_xp, 'coins', prof.coins, 'player_level', prof.player_level, 'created_at', prof.created_at),
    'progress', coalesce((
      select jsonb_agg(jsonb_build_object('adventure_id', adventure_id, 'mission_key', mission_key,
        'completed', completed, 'score', score, 'total', total, 'xp_earned', xp_earned, 'coins_earned', coins_earned))
      from public.player_progress where user_id = uid), '[]'::jsonb),
    'achievements', coalesce((
      select jsonb_agg(jsonb_build_object('achievement_type', achievement_type, 'unlocked_at', unlocked_at))
      from public.achievements where user_id = uid), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(reward_key) from public.reward_claims where user_id = uid), '[]'::jsonb),
    'best_streak', public.kv_best_streak(uid));
end;
$$;

-- ---------------------------------------------------------------- Edge Function helpers (service role only)

-- Stores a validated adventure and one missions row per mission (the server grades from these rows).
create or replace function public.kv_store_adventure(p_user uuid, p_adventure jsonb, p_is_public boolean default false, p_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  adv_id uuid := coalesce(p_id, gen_random_uuid());
  lvl jsonb;
  mis jsonb;
  v_level_index integer := 0;
  v_level_id integer;
begin
  if jsonb_typeof(p_adventure -> 'levels') <> 'array' or jsonb_array_length(p_adventure -> 'levels') = 0 then
    raise exception 'Adventure has no levels' using errcode = '22023';
  end if;

  insert into public.adventures (id, user_id, title, subject, difficulty, language, adventure_data, is_public)
  values (adv_id, p_user, left(coalesce(p_adventure ->> 'title', 'Adventure'), 120),
          left(coalesce(p_adventure ->> 'subject', 'General'), 160),
          coalesce(p_adventure ->> 'difficulty', 'Medium'), coalesce(p_adventure ->> 'language', 'English'),
          p_adventure || jsonb_build_object('id', adv_id::text), p_is_public)
  on conflict (id) do update
    set title = excluded.title, subject = excluded.subject, difficulty = excluded.difficulty,
        language = excluded.language, adventure_data = excluded.adventure_data, is_public = excluded.is_public;

  delete from public.missions where adventure_id = adv_id;

  for lvl in select value from jsonb_array_elements(p_adventure -> 'levels') with ordinality e(value, ord)
             order by (value ->> 'id')::integer, ord loop
    v_level_id := (lvl ->> 'id')::integer;
    for mis in select value from jsonb_array_elements(coalesce(lvl -> 'missions', '[]'::jsonb)) loop
      insert into public.missions (adventure_id, mission_key, level_index, level_id, is_final, title, mission_data)
      values (adv_id, 'L' || v_level_id || '-M' || (mis ->> 'id')::integer, v_level_index, v_level_id, false,
              coalesce(mis ->> 'title', 'Mission'), mis);
    end loop;
    if jsonb_typeof(lvl -> 'finalChallenge') = 'object' then
      insert into public.missions (adventure_id, mission_key, level_index, level_id, is_final, title, mission_data)
      values (adv_id, 'L' || v_level_id || '-FINAL', v_level_index, v_level_id, true,
              coalesce(lvl -> 'finalChallenge' ->> 'title', 'Final Challenge'), lvl -> 'finalChallenge');
    end if;
    v_level_index := v_level_index + 1;
  end loop;
  return adv_id;
end;
$$;

-- Rate-limited start of an AI generation. Serialised per user so parallel requests cannot exceed the limit.
create or replace function public.kv_begin_generation(p_user uuid, p_request jsonb, p_daily_limit integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  used integer;
  gen_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('kv_generation:' || p_user::text, 0));
  select count(*) into used from public.adventure_generations
   where user_id = p_user and counts_toward_limit and created_at > now() - interval '24 hours';
  if used >= p_daily_limit then
    raise exception 'rate_limited' using errcode = 'P0001', detail = used::text;
  end if;
  insert into public.adventure_generations (user_id, request) values (p_user, p_request) returning id into gen_id;
  return gen_id;
end;
$$;

-- ---------------------------------------------------------------- privileges
revoke execute on all functions in schema public from public, anon;

grant execute on function public.submit_mission_result(text, uuid, text, integer[], timestamptz) to authenticated;
grant execute on function public.claim_reward(text) to authenticated;
grant execute on function public.unlock_achievement(text) to authenticated;
grant execute on function public.get_my_state() to authenticated;

-- Internal helpers: not callable by players.
revoke execute on function public.kv_ensure_profile(uuid), public.kv_grant(uuid, integer, integer),
  public.kv_level_complete(uuid, uuid, integer), public.kv_all_regions_unlocked(uuid, uuid, integer),
  public.kv_best_streak(uuid), public.kv_achievement_earned(uuid, text),
  public.kv_store_adventure(uuid, jsonb, boolean, uuid), public.kv_begin_generation(uuid, jsonb, integer)
  from authenticated;
grant execute on function public.kv_store_adventure(uuid, jsonb, boolean, uuid),
  public.kv_begin_generation(uuid, jsonb, integer) to service_role;

-- Future functions in this schema are not executable by clients unless granted explicitly.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
