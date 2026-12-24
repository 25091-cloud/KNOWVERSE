-- Learning analytics: one row per answered question, written only by the server from graded answers.
-- The AI tutor (0010), the multiplayer modes (0011) and the learning dashboard all read or feed this table.
-- Nothing existing changes: submit_mission_result keeps its signature, a trigger on mission_attempts does the work.

create table public.question_results (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references auth.users (id) on delete cascade,
  source          text not null check (source in ('mission', 'review', 'practice', 'coop', 'battle')),
  source_id       text not null check (char_length(source_id) between 1 and 80),
  item_index      integer not null check (item_index >= 0),          -- position inside the source
  adventure_id    uuid references public.adventures (id) on delete set null, -- history survives a deleted adventure
  mission_key     text,
  question_index  integer,                                            -- position inside the mission
  level_index     integer,
  subject         text not null default '',
  topic           text not null default '',
  skill           text not null default '',
  difficulty      text not null default 'Medium',
  correct         boolean not null,
  answered_at     timestamptz not null default now(),
  unique (user_id, source, source_id, item_index)
);
create index question_results_user_time_idx on public.question_results (user_id, answered_at desc);
create index question_results_question_idx on public.question_results (user_id, adventure_id, mission_key, question_index, answered_at desc);
create index question_results_adventure_idx on public.question_results (adventure_id);
comment on table public.question_results is 'One graded answer per row. Written by server functions only; feeds the tutor and the dashboard.';

alter table public.question_results enable row level security;
revoke all on table public.question_results from anon, authenticated;
grant select on table public.question_results to authenticated;
create policy "question results: read own" on public.question_results
  for select to authenticated using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------- filling it
-- Title of the level a mission belongs to: the topic shown in the dashboard.
create or replace function public.kv_level_title(p_adventure uuid, p_level_id integer)
returns text
language sql stable
security definer
set search_path = ''
as $$
  select coalesce((
    select nullif(btrim(l ->> 'title'), '')
    from public.adventures a, jsonb_array_elements(a.adventure_data -> 'levels') l
    where a.id = p_adventure and (l ->> 'id')::integer = p_level_id
    limit 1), 'Level ' || p_level_id);
$$;

create or replace function public.kv_log_attempt(a public.mission_attempts)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.question_results (user_id, source, source_id, item_index, adventure_id, mission_key, question_index,
    level_index, subject, topic, skill, difficulty, correct, answered_at)
  select a.user_id, 'mission', a.attempt_id, (q.ord - 1)::integer, a.adventure_id, a.mission_key, (q.ord - 1)::integer,
         m.level_index, adv.subject, public.kv_level_title(a.adventure_id, m.level_id), coalesce(q.value ->> 'skill', ''),
         coalesce(q.value ->> 'difficulty', 'Medium'),
         public.kv_check_answer(q.value, a.answers[q.ord], a.text_answers -> (q.ord - 1)::integer), a.played_at
  from public.missions m
  join public.adventures adv on adv.id = m.adventure_id
  cross join lateral jsonb_array_elements(m.mission_data -> 'questions') with ordinality q(value, ord)
  where m.adventure_id = a.adventure_id and m.mission_key = a.mission_key and q.ord <= coalesce(array_length(a.answers, 1), 0)
  on conflict (user_id, source, source_id, item_index) do nothing;
$$;

create or replace function public.kv_log_attempt_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Statistics must never stop a player's result from being saved.
  begin
    perform public.kv_log_attempt(new);
  exception when others then
    raise warning 'kv_log_attempt failed: %', sqlerrm;
  end;
  return new;
end;
$$;

create trigger mission_attempts_log after insert on public.mission_attempts
  for each row execute function public.kv_log_attempt_trigger();

-- Attempts made before this migration.
select public.kv_log_attempt(a) from public.mission_attempts a;

-- ---------------------------------------------------------------- adaptive difficulty
-- 1 Foundation, 2 Easy, 3 Medium, 4 Hard, 5 Expert. Starts at the difficulty of the first questions and moves one step per
-- block of 8 answers on the subject: up at 7 of 8 or better, down at 4 of 8 or worse. One answer never moves it.
create or replace function public.kv_adaptive_level(p_user uuid, p_subject text, p_base text default 'Medium')
returns integer
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  lvl integer;
  r record;
begin
  -- The start is fixed by the first eight questions, so a later, harder adventure cannot move the level by itself.
  -- Blocks are counted from the first answer: a new answer never changes an old block.
  for r in
    select block, count(*) filter (where correct) as good, mode() within group (order by difficulty) as asked
    from (select correct, difficulty, (row_number() over (order by answered_at, id) - 1) / 8 as block
          from public.question_results
          where user_id = p_user and lower(btrim(subject)) = lower(btrim(p_subject))) b
    group by block having count(*) = 8 order by block
  loop
    if r.block = 0 then lvl := case lower(r.asked) when 'easy' then 2 when 'hard' then 4 else 3 end; end if;
    if r.good >= 7 then lvl := least(5, lvl + 1);
    elsif r.good <= 4 then lvl := greatest(1, lvl - 1);
    end if;
  end loop;
  return coalesce(lvl, case lower(coalesce(p_base, '')) when 'easy' then 2 when 'hard' then 4 else 3 end);
end;
$$;

-- Mastery per topic from the last 20 answers. Fewer than 5 answers is "new": not enough to judge.
create or replace function public.kv_topic_stats(p_user uuid)
returns table (subject text, topic text, adventure_id uuid, level_index integer, answered integer, correct integer,
               recent integer, recent_correct integer, accuracy numeric, state text, last_at timestamptz)
language sql stable
security definer
set search_path = ''
as $$
  with ranked as (
    select r.*, row_number() over (partition by lower(btrim(r.subject)), r.topic order by r.answered_at desc, r.id desc) as rn
    from public.question_results r where r.user_id = p_user and r.topic <> ''),
  agg as (
    select min(r.subject) as subject, r.topic,
           (array_agg(r.adventure_id order by r.answered_at desc) filter (where r.adventure_id is not null))[1] as adventure_id,
           (array_agg(r.level_index order by r.answered_at desc) filter (where r.level_index is not null))[1] as level_index,
           count(*)::integer as answered, (count(*) filter (where r.correct))::integer as correct,
           (count(*) filter (where r.rn <= 20))::integer as recent,
           (count(*) filter (where r.rn <= 20 and r.correct))::integer as recent_correct,
           max(r.answered_at) as last_at
    from ranked r group by lower(btrim(r.subject)), r.topic)
  select a.subject, a.topic, a.adventure_id, a.level_index, a.answered, a.correct, a.recent, a.recent_correct,
         round(a.recent_correct::numeric / a.recent, 3),
         case when a.recent < 5 then 'new'
              when a.recent >= 8 and a.recent_correct * 100 >= a.recent * 85 then 'strong'
              when a.recent_correct * 100 >= a.recent * 60 then 'learning'
              else 'weak' end,
         a.last_at
  from agg a;
$$;

-- Questions whose latest answer was wrong, in adventures the player can open. A later right answer clears them.
create or replace function public.kv_open_mistakes(p_user uuid)
returns table (adventure_id uuid, mission_key text, question_index integer, level_index integer, subject text, topic text,
               answered_at timestamptz, times_wrong integer, question jsonb)
language sql stable
security definer
set search_path = ''
as $$
  with latest as (
    select distinct on (r.adventure_id, r.mission_key, r.question_index) r.*
    from public.question_results r
    where r.user_id = p_user and r.adventure_id is not null and r.mission_key is not null and r.question_index is not null
    order by r.adventure_id, r.mission_key, r.question_index, r.answered_at desc, r.id desc)
  select l.adventure_id, l.mission_key, l.question_index, l.level_index, l.subject, l.topic, l.answered_at,
         (select count(*)::integer from public.question_results w
          where w.user_id = p_user and w.adventure_id = l.adventure_id and w.mission_key = l.mission_key
            and w.question_index = l.question_index and not w.correct),
         m.mission_data -> 'questions' -> l.question_index
  from latest l
  join public.missions m on m.adventure_id = l.adventure_id and m.mission_key = l.mission_key
  join public.adventures a on a.id = l.adventure_id and (a.is_public or a.user_id = p_user)
  where not l.correct and jsonb_typeof(m.mission_data -> 'questions' -> l.question_index) = 'object';
$$;

-- ---------------------------------------------------------------- client RPCs
create or replace function public.get_learning_stats(p_days integer default 28)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_days integer := least(180, greatest(7, coalesce(p_days, 28)));
  today date := (now() at time zone 'UTC')::date;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  return jsonb_build_object(
    'generated_at', now(),
    'days_requested', v_days,
    'totals', (
      select jsonb_build_object('answered', count(*), 'correct', count(*) filter (where correct),
        'week_answered', count(*) filter (where d > today - 7), 'week_correct', count(*) filter (where d > today - 7 and correct),
        'prev_answered', count(*) filter (where d <= today - 7 and d > today - 14),
        'prev_correct', count(*) filter (where d <= today - 7 and d > today - 14 and correct),
        'active_days_week', count(distinct d) filter (where d > today - 7))
      from (select correct, (answered_at at time zone 'UTC')::date as d from public.question_results where user_id = uid) t),
    'days', coalesce((
      select jsonb_agg(jsonb_build_object('day', d, 'answered', n, 'correct', c) order by d)
      from (select (answered_at at time zone 'UTC')::date as d, count(*) as n, count(*) filter (where correct) as c
            from public.question_results where user_id = uid and (answered_at at time zone 'UTC')::date > today - v_days group by 1) x), '[]'::jsonb),
    'topics', coalesce((
      select jsonb_agg(jsonb_build_object('subject', subject, 'topic', topic, 'adventure_id', adventure_id, 'level_index', level_index,
        'answered', answered, 'correct', correct, 'recent', recent, 'accuracy', accuracy, 'state', state, 'last_at', last_at) order by last_at desc)
      from (select * from public.kv_topic_stats(uid) order by last_at desc limit 60) x), '[]'::jsonb),
    'skills', coalesce((
      select jsonb_agg(jsonb_build_object('subject', subject, 'skill', skill, 'answered', n, 'correct', c) order by subject, skill)
      from (select min(subject) as subject, skill, count(*) as n, count(*) filter (where correct) as c
            from public.question_results where user_id = uid and skill <> '' group by lower(btrim(subject)), skill) x), '[]'::jsonb),
    'difficulty', coalesce((
      select jsonb_agg(jsonb_build_object('subject', subject, 'level', public.kv_adaptive_level(uid, subject, base), 'answered', n) order by last_at desc)
      from (select min(r.subject) as subject, count(*) as n, max(r.answered_at) as last_at,
                   (array_agg(a.difficulty order by r.answered_at desc) filter (where a.id is not null))[1] as base
            from public.question_results r left join public.adventures a on a.id = r.adventure_id
            where r.user_id = uid group by lower(btrim(r.subject)) order by max(r.answered_at) desc limit 12) x), '[]'::jsonb),
    'open_mistakes', (select count(*) from public.kv_open_mistakes(uid)));
end;
$$;

-- The questions to revise, oldest first inside the most-missed ones.
create or replace function public.get_my_mistakes(p_limit integer default 10)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x)) from (
      select * from public.kv_open_mistakes(uid)
      order by times_wrong desc, answered_at limit least(50, greatest(1, coalesce(p_limit, 10)))) x), '[]'::jsonb);
end;
$$;

-- Grades a revision round. p_items: [{adventure_id, mission_key, question_index, choice, text}]. No XP: it only updates
-- mastery, so it cannot be farmed. Idempotent per review id.
create or replace function public.submit_review(p_review_id text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  it jsonb;
  i integer := 0;
  m record;
  q jsonb;
  ok boolean;
  n_correct integer := 0;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if p_review_id is null or char_length(p_review_id) not between 8 and 64 then raise exception 'Invalid review id' using errcode = '22023'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Expected 1 to 20 answers' using errcode = '22023';
  end if;
  if exists (select 1 from public.question_results where user_id = uid and source = 'review' and source_id = p_review_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  for it in select value from jsonb_array_elements(p_items) loop
    select ms.mission_data, ms.level_index, ms.level_id, a.subject into m
    from public.missions ms join public.adventures a on a.id = ms.adventure_id
    where ms.adventure_id = (it ->> 'adventure_id')::uuid and ms.mission_key = it ->> 'mission_key' and (a.is_public or a.user_id = uid);
    if not found then raise exception 'Unknown mission' using errcode = '22023'; end if;
    q := m.mission_data -> 'questions' -> (it ->> 'question_index')::integer;
    if q is null then raise exception 'Unknown question' using errcode = '22023'; end if;
    ok := public.kv_check_answer(q, (it ->> 'choice')::integer, it -> 'text');
    if ok then n_correct := n_correct + 1; end if;
    insert into public.question_results (user_id, source, source_id, item_index, adventure_id, mission_key, question_index,
      level_index, subject, topic, skill, difficulty, correct)
    values (uid, 'review', p_review_id, i, (it ->> 'adventure_id')::uuid, it ->> 'mission_key', (it ->> 'question_index')::integer,
      m.level_index, m.subject, public.kv_level_title((it ->> 'adventure_id')::uuid, m.level_id), coalesce(q ->> 'skill', ''),
      coalesce(q ->> 'difficulty', 'Medium'), ok);
    i := i + 1;
  end loop;
  return jsonb_build_object('duplicate', false, 'correct', n_correct, 'total', i);
end;
$$;

-- ---------------------------------------------------------------- privileges
revoke execute on function public.kv_level_title(uuid, integer), public.kv_log_attempt(public.mission_attempts),
  public.kv_log_attempt_trigger(), public.kv_adaptive_level(uuid, text, text), public.kv_topic_stats(uuid),
  public.kv_open_mistakes(uuid), public.get_learning_stats(integer), public.get_my_mistakes(integer),
  public.submit_review(text, jsonb) from public, anon, authenticated;
grant execute on function public.get_learning_stats(integer), public.get_my_mistakes(integer),
  public.submit_review(text, jsonb) to authenticated;
