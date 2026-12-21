-- Learning modes: typed exercises (code completion, gap fills, speaking) are graded on the server with the SAME
-- rules as the game (Game/src/core/answers.ts). Code is compared as text and never executed.

-- Unicode NFKC and unified quotes.
create or replace function public.kv_norm_base(p text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select translate(normalize(coalesce(p, ''), NFKC), '‘’`´ʼ′“”«»„″', repeat(chr(39), 6) || repeat('"', 6))
$$;

-- Sentences: lower case, single spaces, no punctuation at either end.
create or replace function public.kv_norm_text(p text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select regexp_replace(regexp_replace(replace(lower(public.kv_norm_base(p)), chr(775), ''), '\s+', ' ', 'g'),
                        '^[\s.,!?;:¡¿؟،。]+|[\s.,!?;:¡¿؟،。]+$', '', 'g')
$$;

-- Code: case-sensitive, whitespace removed.
create or replace function public.kv_norm_code(p text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select regexp_replace(public.kv_norm_base(p), '\s+', '', 'g')
$$;

-- Speech transcripts: like kv_norm_text, punctuation removed everywhere.
create or replace function public.kv_norm_speech(p text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select trim(regexp_replace(regexp_replace(public.kv_norm_text(p), '[.,!?;:¡¿؟،。''"()-]', '', 'g'), '\s+', ' ', 'g'))
$$;

-- Levenshtein distance over characters (code points).
create or replace function public.kv_levenshtein(a text, b text)
returns integer
language plpgsql immutable parallel safe
set search_path = ''
as $$
declare
  x text[] := regexp_split_to_array(coalesce(a, ''), '');
  y text[] := regexp_split_to_array(coalesce(b, ''), '');
  n integer := char_length(coalesce(a, ''));
  m integer := char_length(coalesce(b, ''));
  prev integer[];
  cur integer[];
  i integer;
  j integer;
begin
  if n = 0 then return m; end if;
  if m = 0 then return n; end if;
  prev := array(select generate_series(0, m));
  for i in 1 .. n loop
    cur := array[i] || array_fill(0, array[m]);
    for j in 1 .. m loop
      cur[j + 1] := least(prev[j + 1] + 1, cur[j] + 1, prev[j] + case when x[i] = y[j] then 0 else 1 end);
    end loop;
    prev := cur;
  end loop;
  return prev[m + 1];
end;
$$;

-- At least 80% similar: distance * 5 <= length (the game uses the same integer form).
create or replace function public.kv_speech_matches(said text, accepted text)
returns boolean
language sql immutable parallel safe
set search_path = ''
as $$
  select greatest(char_length(said), char_length(accepted)) > 0
     and public.kv_levenshtein(said, accepted) * 5 <= greatest(char_length(said), char_length(accepted))
$$;

-- Is one answer to one question correct? p_choice: MCQ option index (original order), or 0 for an answered typed
-- question; p_text: the typed answer, one string per blank (speaking: the transcript).
create or replace function public.kv_check_answer(q jsonb, p_choice integer, p_text jsonb)
returns boolean
language plpgsql immutable parallel safe
set search_path = ''
as $$
declare
  kind text := coalesce(q ->> 'kind', 'mcq');
  groups jsonb := coalesce(q -> 'answers', '[]'::jsonb);
  n integer;
  i integer;
  v text;
  said text;
begin
  if p_choice is null or p_choice < 0 then return false; end if;
  if kind = 'mcq' then
    return p_choice = (q ->> 'correctAnswerIndex')::integer;
  end if;
  if kind not in ('code_completion', 'fill_blank', 'speaking') then return false; end if;
  if p_text is null or jsonb_typeof(p_text) <> 'array' or jsonb_typeof(groups) <> 'array' then return false; end if;
  -- A flat list of strings means one blank with several accepted answers.
  if jsonb_array_length(groups) > 0 and jsonb_typeof(groups -> 0) = 'string' then groups := jsonb_build_array(groups); end if;

  if kind = 'speaking' then
    said := public.kv_norm_speech(p_text ->> 0);
    if said = '' then return false; end if;
    return exists (select 1 from jsonb_array_elements_text(coalesce(groups -> 0, '[]'::jsonb)) acc
                   where public.kv_speech_matches(said, public.kv_norm_speech(acc)));
  end if;

  n := jsonb_array_length(groups);
  if n = 0 or jsonb_array_length(p_text) <> n then return false; end if;
  for i in 0 .. n - 1 loop
    if kind = 'code_completion' then
      v := public.kv_norm_code(p_text ->> i);
      if v = '' or not exists (select 1 from jsonb_array_elements_text(groups -> i) acc where public.kv_norm_code(acc) = v) then
        return false;
      end if;
    else
      v := public.kv_norm_text(p_text ->> i);
      if v = '' or not exists (select 1 from jsonb_array_elements_text(groups -> i) acc where public.kv_norm_text(acc) = v) then
        return false;
      end if;
    end if;
  end loop;
  return true;
end;
$$;

alter table public.mission_attempts add column if not exists text_answers jsonb;

-- submit_mission_result gains p_text_answers (typed answers per question, null for MCQ). Calls without it (older
-- clients, the Unity version) keep working; the old signature is dropped so there is exactly one function.
drop function if exists public.submit_mission_result(text, uuid, text, integer[], timestamptz);

create or replace function public.submit_mission_result(
  p_attempt_id text,
  p_adventure_id uuid,
  p_mission_key text,
  p_answers integer[],
  p_played_at timestamptz default null,
  p_text_answers jsonb default null)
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
  v_kind text;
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
  if p_text_answers is not null and (jsonb_typeof(p_text_answers) <> 'array' or jsonb_array_length(p_text_answers) <> v_total) then
    raise exception 'Expected % text answers', v_total using errcode = '22023';
  end if;

  for i in 0 .. v_total - 1 loop
    q := v_questions -> i;
    ans := p_answers[i + 1];
    v_kind := coalesce(q ->> 'kind', 'mcq');
    if ans is null or ans < -1 or ans > (case when v_kind = 'mcq' then 3 else 0 end) then
      raise exception 'Invalid answer at %', i using errcode = '22023';
    end if;
    if public.kv_check_answer(q, ans, p_text_answers -> i) then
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
  insert into public.mission_attempts (user_id, attempt_id, adventure_id, mission_key, answers, text_answers, correct, total,
    passed, perfect, xp_attempt, coins_attempt, xp_awarded, coins_awarded, played_at)
  values (uid, p_attempt_id, m.adventure_id, m.mission_key, p_answers, p_text_answers, v_correct, v_total,
    v_passed, v_perfect, v_xp, v_coins, dxp, dcoins, v_played);

  prof := public.kv_grant(uid, dxp, dcoins);
  return jsonb_build_object('duplicate', false, 'correct', v_correct, 'total', v_total, 'passed', v_passed, 'perfect', v_perfect,
    'xp', v_xp, 'coins_attempt', v_coins, 'xp_awarded', dxp, 'coins_awarded', dcoins,
    'total_xp', prof.total_xp, 'coins', prof.coins, 'player_level', prof.player_level);
end;
$$;

revoke all on function public.submit_mission_result(text, uuid, text, integer[], timestamptz, jsonb) from public, anon;
grant execute on function public.submit_mission_result(text, uuid, text, integer[], timestamptz, jsonb) to authenticated;

-- The grading helpers are internal (submit_mission_result runs them as its owner).
revoke execute on function public.kv_norm_base(text), public.kv_norm_text(text), public.kv_norm_code(text),
  public.kv_norm_speech(text), public.kv_levenshtein(text, text), public.kv_speech_matches(text, text),
  public.kv_check_answer(jsonb, integer, jsonb) from public, anon, authenticated;
