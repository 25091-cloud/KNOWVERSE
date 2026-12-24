-- AI tutor "Lumi": stored conversations, practice sets and request limits. The Edge Function `tutor` is the only
-- writer; it verifies the player's token and calls the service-role functions below with that player's id.

create table public.tutor_conversations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  adventure_id  uuid references public.adventures (id) on delete set null,
  title         text not null default '' check (char_length(title) <= 120),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index tutor_conversations_user_idx on public.tutor_conversations (user_id, updated_at desc);
create index tutor_conversations_adventure_idx on public.tutor_conversations (adventure_id);

create table public.tutor_messages (
  id               bigint generated always as identity primary key,
  conversation_id  uuid not null references public.tutor_conversations (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  role             text not null check (role in ('player', 'tutor')),
  mode             text not null check (mode in ('ask', 'explain', 'hint', 'practice', 'review', 'code')),
  body             text not null check (char_length(body) <= 6000),
  data             jsonb not null default '{}'::jsonb,   -- tutor: example code, suggestions, activity
  question_ref     text,                                 -- adventure:mission:index the message is about
  created_at       timestamptz not null default now()
);
create index tutor_messages_conversation_idx on public.tutor_messages (conversation_id, id);
create index tutor_messages_hint_idx on public.tutor_messages (user_id, question_ref) where question_ref is not null;

-- One row per AI request; failed requests are refunded by deleting the row.
create table public.tutor_usage (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index tutor_usage_user_idx on public.tutor_usage (user_id, created_at desc);
create index tutor_usage_time_idx on public.tutor_usage (created_at);

-- Exercises written for one player at their adaptive level. Graded on the server, no XP.
create table public.tutor_practice (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  adventure_id    uuid references public.adventures (id) on delete set null,
  subject         text not null,
  topic           text not null,
  adaptive_level  integer not null check (adaptive_level between 1 and 5),
  questions       jsonb not null,
  correct         integer,
  total           integer not null,
  created_at      timestamptz not null default now(),
  completed_at    timestamptz
);
create index tutor_practice_user_idx on public.tutor_practice (user_id, created_at desc);
create index tutor_practice_adventure_idx on public.tutor_practice (adventure_id);

alter table public.tutor_conversations enable row level security;
alter table public.tutor_messages enable row level security;
alter table public.tutor_usage enable row level security;
alter table public.tutor_practice enable row level security;
revoke all on table public.tutor_conversations, public.tutor_messages, public.tutor_usage, public.tutor_practice from anon, authenticated;

-- Players read their own conversations and can delete them (their messages go too). Usage and practice sets are
-- internal, so there is no policy for them.
grant select, delete on table public.tutor_conversations to authenticated;
grant select on table public.tutor_messages to authenticated;
create policy "tutor conversations: read own" on public.tutor_conversations
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "tutor conversations: delete own" on public.tutor_conversations
  for delete to authenticated using ((select auth.uid()) = user_id);
create policy "tutor messages: read own" on public.tutor_messages
  for select to authenticated using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------- limits
-- Reserves one AI request, or raises rate_limited (daily), slow_down (per minute) or tutor_busy (everyone together).
create or replace function public.kv_tutor_begin(p_user uuid, p_daily integer, p_guest_daily integer, p_per_minute integer, p_global_daily integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  used integer;
  v_id uuid;
begin
  -- One lock for the global counter: requests are rare and the critical section is a few index lookups.
  perform pg_advisory_xact_lock(hashtextextended('kv_tutor', 0));
  select case when coalesce(u.is_anonymous, false) then p_guest_daily else p_daily end into v_limit from auth.users u where u.id = p_user;
  if v_limit is null then raise exception 'unknown_user' using errcode = 'P0001'; end if;
  if (select count(*) from public.tutor_usage where user_id = p_user and created_at > now() - interval '1 minute') >= p_per_minute then
    raise exception 'slow_down' using errcode = 'P0001';
  end if;
  select count(*) into used from public.tutor_usage where user_id = p_user and created_at > now() - interval '24 hours';
  if used >= v_limit then raise exception 'rate_limited' using errcode = 'P0001', detail = v_limit::text; end if;
  if (select count(*) from public.tutor_usage where created_at > now() - interval '24 hours') >= p_global_daily then
    raise exception 'tutor_busy' using errcode = 'P0001';
  end if;
  delete from public.tutor_usage where created_at < now() - interval '3 days';
  insert into public.tutor_usage (user_id) values (p_user) returning id into v_id;
  return jsonb_build_object('id', v_id, 'used', used + 1, 'limit', v_limit);
end;
$$;

create or replace function public.kv_tutor_refund(p_usage uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.tutor_usage where id = p_usage;
$$;

-- ---------------------------------------------------------------- what the tutor knows
-- Learning data of ONE player. Contains no name, email or user id, because it is sent to the AI provider.
-- Null when the adventure is not theirs (or public).
create or replace function public.kv_tutor_context(p_user uuid, p_adventure uuid, p_conversation uuid default null,
  p_mission_key text default null, p_question_index integer default null)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a public.adventures;
  m public.missions;
  v_level integer;
  v_levels integer;
  v_ref text;
begin
  select * into a from public.adventures where id = p_adventure and (is_public or user_id = p_user);
  if not found then return null; end if;
  select coalesce(max(level_index) + 1, 0) into v_levels from public.missions where adventure_id = a.id;
  v_level := 0;
  while v_level < v_levels - 1 and public.kv_level_complete(p_user, a.id, v_level) loop v_level := v_level + 1; end loop;
  if p_mission_key is not null then
    select * into m from public.missions where adventure_id = a.id and mission_key = p_mission_key;
    v_ref := a.id || ':' || p_mission_key || ':' || coalesce(p_question_index, 0);
  end if;

  return jsonb_build_object(
    'adventure', jsonb_build_object('id', a.id, 'title', a.title, 'subject', a.subject, 'difficulty', a.difficulty, 'language', a.language,
      'category', coalesce(a.adventure_data ->> 'category', 'general'), 'modes', coalesce(a.adventure_data -> 'modes', '[]'::jsonb),
      'targetLanguage', coalesce(a.adventure_data ->> 'targetLanguage', ''), 'targetLevel', coalesce(a.adventure_data ->> 'targetLevel', '')),
    'level', (select jsonb_build_object('index', v_level, 'count', v_levels, 'title', l ->> 'title', 'topics', coalesce(l -> 'topics', '[]'::jsonb))
              from public.missions ms, jsonb_array_elements(a.adventure_data -> 'levels') l
              where ms.adventure_id = a.id and ms.level_index = v_level and (l ->> 'id')::integer = ms.level_id limit 1),
    'completedMissions', (select count(*) from public.player_progress where user_id = p_user and adventure_id = a.id and completed),
    'totalMissions', (select count(*) from public.missions where adventure_id = a.id),
    'adaptiveLevel', public.kv_adaptive_level(p_user, a.subject, a.difficulty),
    'topics', coalesce((select jsonb_agg(jsonb_build_object('topic', topic, 'state', state, 'accuracy', accuracy, 'answered', answered, 'levelIndex', level_index) order by last_at desc)
                        from (select * from public.kv_topic_stats(p_user) t where lower(btrim(t.subject)) = lower(btrim(a.subject)) order by t.last_at desc limit 12) x), '[]'::jsonb),
    'openMistakes', (select count(*) from public.kv_open_mistakes(p_user) o where o.adventure_id = a.id),
    'mistakes', coalesce((select jsonb_agg(jsonb_build_object('topic', topic, 'timesWrong', times_wrong, 'question', question))
                          from (select * from public.kv_open_mistakes(p_user) o where o.adventure_id = a.id order by times_wrong desc, answered_at desc limit 5) x), '[]'::jsonb),
    'question', case when m.id is null then null else m.mission_data -> 'questions' -> coalesce(p_question_index, 0) end,
    'questionTopic', case when m.id is null then null else public.kv_level_title(a.id, m.level_id) end,
    'questionIsFinal', coalesce(m.is_final, false),
    'hintsUsed', (select count(*) from public.tutor_messages where user_id = p_user and question_ref = v_ref and role = 'tutor' and mode = 'hint'
                  and created_at > now() - interval '12 hours'),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('role', role, 'mode', mode, 'body', body) order by id)
                          from (select * from public.tutor_messages where conversation_id = p_conversation and user_id = p_user order by id desc limit 8) x), '[]'::jsonb));
end;
$$;

-- Saves the player's message and the tutor's reply together. A conversation id that is not the player's starts a new one.
create or replace function public.kv_tutor_save(p_user uuid, p_conversation uuid, p_adventure uuid, p_mode text,
  p_player text, p_tutor text, p_data jsonb, p_question_ref text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.tutor_conversations set updated_at = now() where id = p_conversation and user_id = p_user returning id into v_id;
  if v_id is null then
    insert into public.tutor_conversations (user_id, adventure_id, title) values (p_user, p_adventure, left(p_player, 120)) returning id into v_id;
  end if;
  insert into public.tutor_messages (conversation_id, user_id, role, mode, body, question_ref) values (v_id, p_user, 'player', p_mode, left(p_player, 6000), p_question_ref);
  insert into public.tutor_messages (conversation_id, user_id, role, mode, body, data, question_ref)
  values (v_id, p_user, 'tutor', p_mode, left(p_tutor, 6000), coalesce(p_data, '{}'::jsonb), p_question_ref);
  return v_id;
end;
$$;

create or replace function public.kv_tutor_save_practice(p_user uuid, p_adventure uuid, p_topic text, p_level integer, p_questions jsonb)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into public.tutor_practice (user_id, adventure_id, subject, topic, adaptive_level, questions, total)
  select p_user, a.id, a.subject, left(p_topic, 200), least(5, greatest(1, p_level)), p_questions, jsonb_array_length(p_questions)
  from public.adventures a where a.id = p_adventure and (a.is_public or a.user_id = p_user)
  returning id;
$$;

-- Player RPC: grades a practice set and adds it to the learning history. It gives no XP.
create or replace function public.submit_tutor_practice(p_practice uuid, p_answers integer[], p_text_answers jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  p public.tutor_practice;
  i integer;
  q jsonb;
  ok boolean;
  n integer := 0;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  select * into p from public.tutor_practice where id = p_practice and user_id = uid for update;
  if not found then raise exception 'Unknown practice' using errcode = '22023'; end if;
  if p.completed_at is not null then return jsonb_build_object('duplicate', true, 'correct', p.correct, 'total', p.total); end if;
  if coalesce(array_length(p_answers, 1), 0) <> p.total then raise exception 'Expected % answers', p.total using errcode = '22023'; end if;
  for i in 0 .. p.total - 1 loop
    q := p.questions -> i;
    ok := public.kv_check_answer(q, p_answers[i + 1], p_text_answers -> i);
    if ok then n := n + 1; end if;
    insert into public.question_results (user_id, source, source_id, item_index, adventure_id, subject, topic, skill, difficulty, correct)
    values (uid, 'practice', p.id::text, i, p.adventure_id, p.subject, p.topic, coalesce(q ->> 'skill', ''), coalesce(q ->> 'difficulty', 'Medium'), ok);
  end loop;
  update public.tutor_practice set completed_at = now(), correct = n where id = p.id;
  return jsonb_build_object('duplicate', false, 'correct', n, 'total', p.total);
end;
$$;

-- ---------------------------------------------------------------- privileges
revoke execute on function public.kv_tutor_begin(uuid, integer, integer, integer, integer), public.kv_tutor_refund(uuid),
  public.kv_tutor_context(uuid, uuid, uuid, text, integer), public.kv_tutor_save(uuid, uuid, uuid, text, text, text, jsonb, text),
  public.kv_tutor_save_practice(uuid, uuid, text, integer, jsonb), public.submit_tutor_practice(uuid, integer[], jsonb)
  from public, anon, authenticated;
grant execute on function public.kv_tutor_begin(uuid, integer, integer, integer, integer), public.kv_tutor_refund(uuid),
  public.kv_tutor_context(uuid, uuid, uuid, text, integer), public.kv_tutor_save(uuid, uuid, uuid, text, text, text, jsonb, text),
  public.kv_tutor_save_practice(uuid, uuid, text, integer, jsonb) to service_role;
grant execute on function public.submit_tutor_practice(uuid, integer[], jsonb) to authenticated;
