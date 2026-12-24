-- Multiplayer learning: friends, invitations, sessions, co-op missions and quiz battles.
--
-- The server owns everything that matters: questions, the clock, answers, scores and rewards. Clients call the RPCs at
-- the end of this file and read snapshots that never contain an answer before the round is closed. After every change
-- the server sends a small Realtime broadcast ("something changed"), and clients fetch a new snapshot. Player movement
-- is client-to-client Realtime Broadcast and never touches the database.
--
-- There is no background job: any member's request moves the clock forward (kv_session_advance), so a match continues
-- when the host leaves or loses the connection.

-- ---------------------------------------------------------------- public player cards
alter table public.profiles add column if not exists player_code text;
alter table public.profiles add column if not exists discoverable boolean not null default true;
alter table public.profiles add column if not exists last_seen_at timestamptz;
comment on column public.profiles.player_code is 'Shareable code for adding a friend. Random, not derived from the user id.';
comment on column public.profiles.discoverable is 'False: the player is found by code only, not by name.';

-- Letters and digits that cannot be confused with each other.
create or replace function public.kv_random_code(p_length integer)
returns text
language sql volatile
set search_path = ''
as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + get_byte(b, i) % 31, 1), '')
  from (select extensions.gen_random_bytes(p_length) as b) r, generate_series(0, p_length - 1) i;
$$;

create or replace function public.kv_profile_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  while new.player_code is null or exists (select 1 from public.profiles where player_code = new.player_code and id <> new.id) loop
    new.player_code := public.kv_random_code(8);
  end loop;
  return new;
end;
$$;
create trigger profiles_code before insert on public.profiles for each row execute function public.kv_profile_code();
do $$
declare
  r record;
begin
  for r in select id from public.profiles where player_code is null loop
    update public.profiles set player_code = public.kv_random_code(8) where id = r.id;
  end loop;
end $$;
alter table public.profiles alter column player_code set not null;
alter table public.profiles add constraint profiles_player_code_key unique (player_code);
create index profiles_username_search_idx on public.profiles (lower(username) text_pattern_ops) where discoverable;
grant update (discoverable) on table public.profiles to authenticated;

-- ---------------------------------------------------------------- tables
create table public.friendships (
  user_a        uuid not null references auth.users (id) on delete cascade,
  user_b        uuid not null references auth.users (id) on delete cascade,
  requested_by  uuid not null references auth.users (id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at    timestamptz not null default now(),
  responded_at  timestamptz,
  primary key (user_a, user_b),
  check (user_a < user_b),
  check (requested_by in (user_a, user_b))
);
create index friendships_b_idx on public.friendships (user_b);
create index friendships_requested_idx on public.friendships (requested_by, created_at desc);

create table public.multiplayer_sessions (
  id              uuid primary key default gen_random_uuid(),
  code            text not null,
  mode            text not null check (mode in ('coop', 'battle')),
  status          text not null default 'lobby' check (status in ('lobby', 'active', 'finished', 'cancelled')),
  host_id         uuid references auth.users (id) on delete set null,
  adventure_id    uuid references public.adventures (id) on delete set null,
  adventure_title text not null default '',
  subject         text not null default '',
  question_count  integer not null default 7 check (question_count between 3 and 15),
  max_players     integer not null check (max_players between 2 and 8),
  questions       jsonb not null default '[]'::jsonb,  -- WITH answers: never leaves the server before the reveal
  round           integer not null default 0,
  phase           text not null default 'lobby' check (phase in ('lobby', 'countdown', 'question', 'reveal', 'finished')),
  phase_started_at timestamptz,
  phase_ends_at   timestamptz,
  state           jsonb not null default '{}'::jsonb,  -- co-op: stages, hearts, assignments, clues, votes
  outcome         text check (outcome in ('won', 'lost', 'done')),
  version         integer not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  started_at      timestamptz,
  ended_at        timestamptz
);
create unique index multiplayer_sessions_code_idx on public.multiplayer_sessions (code) where status in ('lobby', 'active');
create index multiplayer_sessions_open_idx on public.multiplayer_sessions (status, updated_at);
create index multiplayer_sessions_host_idx on public.multiplayer_sessions (host_id);
create index multiplayer_sessions_adventure_idx on public.multiplayer_sessions (adventure_id);

create table public.multiplayer_players (
  session_id     uuid not null references public.multiplayer_sessions (id) on delete cascade,
  user_id        uuid not null references auth.users (id) on delete cascade,
  joined_at      timestamptz not null default clock_timestamp(),
  left_at        timestamptz,
  last_seen_at   timestamptz not null default now(),
  ready          boolean not null default false,
  score          integer not null default 0,
  correct        integer not null default 0,
  placement      integer,
  xp_awarded     integer not null default 0,
  coins_awarded  integer not null default 0,
  primary key (session_id, user_id)
);
create index multiplayer_players_user_idx on public.multiplayer_players (user_id, joined_at desc);

-- Battle: the one answer per round. Co-op: the first try of each player per stage (retries are not logged).
create table public.multiplayer_answers (
  session_id   uuid not null references public.multiplayer_sessions (id) on delete cascade,
  round        integer not null,
  user_id      uuid not null references auth.users (id) on delete cascade,
  question     integer not null,
  choice       integer not null,
  text_answer  jsonb,
  correct      boolean not null,
  points       integer not null default 0,
  elapsed_ms   integer not null default 0,
  created_at   timestamptz not null default now(),
  primary key (session_id, round, user_id)
);
create index multiplayer_answers_user_idx on public.multiplayer_answers (user_id);

create table public.multiplayer_invites (
  session_id  uuid not null references public.multiplayer_sessions (id) on delete cascade,
  from_user   uuid not null references auth.users (id) on delete cascade,
  to_user     uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (session_id, to_user)
);
create index multiplayer_invites_to_idx on public.multiplayer_invites (to_user, created_at desc);
create index multiplayer_invites_from_idx on public.multiplayer_invites (from_user);

-- No client reads or writes these tables directly: everything goes through the functions below.
alter table public.friendships enable row level security;
alter table public.multiplayer_sessions enable row level security;
alter table public.multiplayer_players enable row level security;
alter table public.multiplayer_answers enable row level security;
alter table public.multiplayer_invites enable row level security;
revoke all on table public.friendships, public.multiplayer_sessions, public.multiplayer_players,
  public.multiplayer_answers, public.multiplayer_invites from anon, authenticated;

-- ---------------------------------------------------------------- Realtime
-- Private channels: "session:<id>" for the members of a session, "user:<id>" for that player only.
create or replace function public.kv_can_access_topic(p_topic text)
returns boolean
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_id uuid;
begin
  if uid is null or p_topic !~ '^(session|user):[0-9a-f-]{36}$' then return false; end if;
  v_id := split_part(p_topic, ':', 2)::uuid;
  if split_part(p_topic, ':', 1) = 'user' then return v_id = uid; end if;
  return exists (select 1 from public.multiplayer_players where session_id = v_id and user_id = uid and left_at is null);
exception when others then
  return false;
end;
$$;

create policy "knowverse: read own channels" on realtime.messages
  for select to authenticated
  using (extension in ('broadcast', 'presence') and (select public.kv_can_access_topic((select realtime.topic()))));
-- Members may broadcast (movement, quick messages) and track presence in their session. "user:" channels are
-- written by the server only.
create policy "knowverse: write session channels" on realtime.messages
  for insert to authenticated
  with check (extension in ('broadcast', 'presence') and (select realtime.topic()) like 'session:%'
    and (select public.kv_can_access_topic((select realtime.topic()))));

-- A failed notification must never undo a game action: clients also poll while their channel is down.
create or replace function public.kv_notify(p_topic text, p_event text, p_payload jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(p_payload, p_event, p_topic, true);
exception when others then
  raise warning 'kv_notify failed: %', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------- shared helpers
create or replace function public.kv_player_card(p_user uuid)
returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', id, 'username', case when username = '' then 'Explorer' else username end, 'avatar', avatar, 'level', player_level)
  from public.profiles where id = p_user;
$$;

create or replace function public.kv_relation(p_me uuid, p_other uuid)
returns text
language sql stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case when status = 'accepted' then 'friends'
                when status = 'pending' and requested_by = p_me then 'outgoing'
                when status = 'pending' then 'incoming'
                -- A declined request still looks pending to the player who sent it.
                when requested_by = p_me and responded_at > now() - interval '7 days' then 'outgoing'
                else 'none' end
    from public.friendships where user_a = least(p_me, p_other) and user_b = greatest(p_me, p_other)), 'none');
$$;

-- The question without anything that gives the answer away.
create or replace function public.kv_public_question(q jsonb)
returns jsonb
language sql immutable
set search_path = ''
as $$
  select case when q is null then null else jsonb_build_object('kind', coalesce(q ->> 'kind', 'mcq'), 'skill', coalesce(q ->> 'skill', ''),
    'question', q ->> 'question', 'options', coalesce(q -> 'options', '[]'::jsonb), 'code', coalesce(q ->> 'code', ''),
    'template', coalesce(q ->> 'template', ''), 'passage', coalesce(q ->> 'passage', ''), 'difficulty', coalesce(q ->> 'difficulty', 'Medium'),
    'blanks', case when coalesce(q ->> 'kind', 'mcq') = 'mcq' then 0 else jsonb_array_length(coalesce(q -> 'answers', '[]'::jsonb)) end) end;
$$;

create or replace function public.kv_expected_answer(q jsonb)
returns text
language sql immutable
set search_path = ''
as $$
  select case when coalesce(q ->> 'kind', 'mcq') = 'mcq' then q -> 'options' ->> (q ->> 'correctAnswerIndex')::integer
    else (select string_agg(g.value ->> 0, '  ·  ' order by g.ord) from jsonb_array_elements(q -> 'answers') with ordinality g(value, ord)) end;
$$;

-- Random questions of an adventure that work in a match (no speaking or listening), easiest first, options shuffled.
create or replace function public.kv_pick_questions(p_adventure uuid, p_count integer, p_mcq_only boolean default false)
returns jsonb
language sql volatile
security definer
set search_path = ''
as $$
  with pool as (
    select q.value as q, m.mission_key, m.level_index, m.level_id, (q.ord - 1)::integer as idx, random() as r
    from public.missions m cross join lateral jsonb_array_elements(m.mission_data -> 'questions') with ordinality q(value, ord)
    where m.adventure_id = p_adventure and coalesce(q.value ->> 'audioText', '') = ''
      and coalesce(q.value ->> 'kind', 'mcq') in ('mcq', 'code_completion', 'fill_blank')
      and (not p_mcq_only or coalesce(q.value ->> 'kind', 'mcq') = 'mcq')),
  picked as (select * from pool order by r limit p_count),
  shuffled as (
    select p.*, o.options, o.correct
    from picked p left join lateral (
      select jsonb_agg(x.value order by x.k) as options, (max(x.pos) filter (where x.ord - 1 = (p.q ->> 'correctAnswerIndex')::integer))::integer as correct
      from (select value, ord, k, row_number() over (order by k) - 1 as pos
            from (select value, ord, random() as k from jsonb_array_elements(coalesce(p.q -> 'options', '[]'::jsonb)) with ordinality e(value, ord)) s) x
    ) o on coalesce(p.q ->> 'kind', 'mcq') = 'mcq')
  select coalesce(jsonb_agg(
    s.q || case when s.options is null then '{}'::jsonb else jsonb_build_object('options', s.options, 'correctAnswerIndex', s.correct) end
        || jsonb_build_object('_mission', s.mission_key, '_index', s.idx, '_level', s.level_index, '_topic', public.kv_level_title(p_adventure, s.level_id))
    order by case s.q ->> 'difficulty' when 'Easy' then 0 when 'Hard' then 2 else 1 end, s.r), '[]'::jsonb)
  from shuffled s;
$$;

create or replace function public.kv_active_players(p_session uuid)
returns table (user_id uuid)
language sql stable
security definer
set search_path = ''
as $$
  select p.user_id from public.multiplayer_players p
  where p.session_id = p_session and p.left_at is null and p.last_seen_at > now() - interval '25 seconds'
  order by p.joined_at;
$$;

create or replace function public.kv_session_changed(p_session uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v integer;
begin
  update public.multiplayer_sessions set version = version + 1, updated_at = now() where id = p_session returning version into v;
  perform public.kv_notify('session:' || p_session, 'state', jsonb_build_object('version', v));
end;
$$;

-- Multiplayer rewards are small and capped per player per 24 hours, so matches cannot be farmed.
create or replace function public.kv_session_reward(p_session uuid, p_user uuid, p_xp integer, p_coins integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  used_xp integer;
  used_coins integer;
  gx integer;
  gc integer;
begin
  select coalesce(sum(p.xp_awarded), 0), coalesce(sum(p.coins_awarded), 0) into used_xp, used_coins
  from public.multiplayer_players p join public.multiplayer_sessions s on s.id = p.session_id
  where p.user_id = p_user and s.ended_at > now() - interval '24 hours';
  gx := least(greatest(0, p_xp), greatest(0, 150 - used_xp));
  gc := least(greatest(0, p_coins), greatest(0, 100 - used_coins));
  update public.multiplayer_players set xp_awarded = gx, coins_awarded = gc where session_id = p_session and user_id = p_user;
  if gx > 0 or gc > 0 then perform public.kv_grant(p_user, gx, gc); end if;
end;
$$;

-- Closes a session once: placements, rewards and the learning history.
create or replace function public.kv_session_finish(p_session uuid, p_outcome text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.multiplayer_sessions;
  r record;
  v_players integer;
  hearts integer;
begin
  select * into s from public.multiplayer_sessions where id = p_session for update;
  if s.status <> 'active' then return; end if;
  update public.multiplayer_sessions set status = 'finished', phase = 'finished', phase_ends_at = null, ended_at = now(), outcome = p_outcome where id = p_session;

  update public.multiplayer_players p set score = t.points, correct = t.good
  from (select user_id, sum(points)::integer as points, (count(*) filter (where correct))::integer as good
        from public.multiplayer_answers where session_id = p_session group by user_id) t
  where p.session_id = p_session and p.user_id = t.user_id;

  if s.mode = 'battle' then
    -- Score, then right answers, then the faster player. Equal on all three is a shared place.
    update public.multiplayer_players p set placement = t.place
    from (select p2.user_id, rank() over (order by p2.score desc, p2.correct desc,
                 coalesce((select sum(a.elapsed_ms) from public.multiplayer_answers a where a.session_id = p_session and a.user_id = p2.user_id), 0)) as place
          from public.multiplayer_players p2
          where p2.session_id = p_session and p2.left_at is null) t
    where p.session_id = p_session and p.user_id = t.user_id;
  end if;

  select count(distinct user_id) into v_players from public.multiplayer_answers where session_id = p_session;
  hearts := coalesce((s.state ->> 'hearts')::integer, 0);
  -- Only players who really took part are rewarded, and winning needs a real opponent.
  for r in select p.* from public.multiplayer_players p
           where p.session_id = p_session and p.left_at is null
             and exists (select 1 from public.multiplayer_answers a where a.session_id = p_session and a.user_id = p.user_id) loop
    if s.mode = 'battle' then
      perform public.kv_session_reward(p_session, r.user_id,
        r.correct * 4 + case when r.placement = 1 and v_players > 1 and r.correct > 0 then 15 else 0 end,
        r.correct * 2 + case when r.placement = 1 and v_players > 1 and r.correct > 0 then 10 else 0 end);
    elsif p_outcome = 'won' then
      perform public.kv_session_reward(p_session, r.user_id, 20 + 5 * hearts, 15);  -- the same for the whole team
    else
      perform public.kv_session_reward(p_session, r.user_id, r.correct * 3, 0);
    end if;
  end loop;

  insert into public.question_results (user_id, source, source_id, item_index, adventure_id, mission_key, question_index,
    level_index, subject, topic, skill, difficulty, correct, answered_at)
  select a.user_id, s.mode, p_session::text, a.round, s.adventure_id, q ->> '_mission', (q ->> '_index')::integer, (q ->> '_level')::integer,
         s.subject, coalesce(q ->> '_topic', ''), coalesce(q ->> 'skill', ''), coalesce(q ->> 'difficulty', 'Medium'), a.correct, a.created_at
  from public.multiplayer_answers a cross join lateral (select s.questions -> a.question as q) x
  where a.session_id = p_session
  on conflict (user_id, source, source_id, item_index) do nothing;
end;
$$;

-- ---------------------------------------------------------------- co-op stages
-- "split": every player gets a different question, and a clue for a teammate's question. "council": one question that the
-- whole team must agree on.
create or replace function public.kv_coop_clue(q jsonb)
returns text
language sql volatile
set search_path = ''
as $$
  select case when coalesce(q ->> 'kind', 'mcq') = 'mcq' then
      'It is not: ' || (select string_agg('"' || t.value || '"', ' or ') from (
        select value from jsonb_array_elements_text(q -> 'options') with ordinality e(value, ord)
        where ord - 1 <> (q ->> 'correctAnswerIndex')::integer order by random() limit 2) t)
    else (select string_agg('starts with "' || left(g.value ->> 0, 1) || '" and has ' || char_length(g.value ->> 0) || ' characters', '; then ' order by g.ord)
          from jsonb_array_elements(q -> 'answers') with ordinality g(value, ord)) end;
$$;

create or replace function public.kv_coop_begin_stage(p_session uuid, p_stage integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.multiplayer_sessions;
  stage jsonb;
  ids uuid[];
  n integer;
  i integer;
  assign jsonb := '{}'::jsonb;
  holders jsonb := '{}'::jsonb;
  clues jsonb := '{}'::jsonb;
begin
  select * into s from public.multiplayer_sessions where id = p_session;
  stage := s.state -> 'stages' -> p_stage;
  if stage ->> 'kind' = 'split' then
    select array_agg(user_id) into ids from (
      select p.user_id from public.multiplayer_players p where p.session_id = p_session and p.left_at is null order by p.joined_at) x;
    n := least(array_length(ids, 1), jsonb_array_length(stage -> 'q'));
    for i in 1 .. n loop
      assign := assign || jsonb_build_object(ids[i]::text, stage -> 'q' -> (i - 1));
      if n > 1 then
        -- The next player in the ring holds this player's clue.
        holders := holders || jsonb_build_object(ids[i]::text, ids[1 + i % n]);
        clues := clues || jsonb_build_object(ids[i]::text, public.kv_coop_clue(s.questions -> (stage -> 'q' ->> (i - 1))::integer));
      end if;
    end loop;
  end if;
  update public.multiplayer_sessions set round = p_stage, phase = 'question', phase_started_at = now(), phase_ends_at = now() + interval '90 seconds',
    state = state || jsonb_build_object('assign', assign, 'holders', holders, 'clues', clues, 'sent', '[]'::jsonb, 'solved', '[]'::jsonb,
      'wrong', '{}'::jsonb, 'votes', '{}'::jsonb, 'out', '[]'::jsonb, 'event', '')
  where id = p_session;
end;
$$;

create or replace function public.kv_coop_lose_heart(p_session uuid, p_event text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  h integer;
begin
  update public.multiplayer_sessions
     set state = state || jsonb_build_object('hearts', greatest(0, (state ->> 'hearts')::integer - 1), 'event', p_event)
   where id = p_session returning (state ->> 'hearts')::integer into h;
  if h <= 0 then perform public.kv_session_finish(p_session, 'lost'); end if;
  return h;
end;
$$;

-- ---------------------------------------------------------------- the clock
create or replace function public.kv_round_seconds(q jsonb)
returns integer
language sql immutable
set search_path = ''
as $$
  select case when coalesce(q ->> 'kind', 'mcq') <> 'mcq' then 45 when char_length(coalesce(q ->> 'passage', '')) > 0 then 60
              when char_length(coalesce(q ->> 'code', '')) > 0 then 35 else 25 end;
$$;

-- Moves a session to its next phase when it is time. The caller holds the row lock. Returns whether anything changed.
create or replace function public.kv_session_advance(p_session uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.multiplayer_sessions;
  waiting integer;
  done integer;
  v_last integer;
begin
  select * into s from public.multiplayer_sessions where id = p_session;
  if s.status <> 'active' then return false; end if;

  if s.phase in ('countdown', 'reveal') then
    if now() < s.phase_ends_at then return false; end if;
    v_last := case when s.mode = 'battle' then jsonb_array_length(s.questions) else jsonb_array_length(s.state -> 'stages') end - 1;
    if s.phase = 'reveal' and s.round >= v_last then
      perform public.kv_session_finish(p_session, case when s.mode = 'battle' then 'done' else 'won' end);
    elsif s.mode = 'coop' then
      perform public.kv_coop_begin_stage(p_session, case when s.phase = 'countdown' then 0 else s.round + 1 end);
    else
      update public.multiplayer_sessions set round = case when s.phase = 'countdown' then 0 else s.round + 1 end, phase = 'question', phase_started_at = now(),
        phase_ends_at = now() + make_interval(secs => public.kv_round_seconds(s.questions -> case when s.phase = 'countdown' then 0 else s.round + 1 end))
      where id = p_session;
    end if;
    return true;
  end if;

  -- phase = 'question'
  if s.mode = 'battle' then
    select count(*) into done from public.multiplayer_answers where session_id = p_session and round = s.round;
    select count(*) into waiting from public.kv_active_players(p_session) a
      where not exists (select 1 from public.multiplayer_answers x where x.session_id = p_session and x.round = s.round and x.user_id = a.user_id);
    if (done > 0 and waiting = 0) or now() >= s.phase_ends_at + interval '1 second' then
      update public.multiplayer_sessions set phase = 'reveal', phase_started_at = now(), phase_ends_at = now() + interval '6 seconds' where id = p_session;
      return true;
    end if;
    return false;
  end if;

  if s.state -> 'stages' -> s.round ->> 'kind' = 'split' then
    -- Disconnected players do not hold the team up.
    select count(*) into waiting from public.kv_active_players(p_session) a
      where (s.state -> 'assign') ? a.user_id::text and not (s.state -> 'solved') ? a.user_id::text;
    done := jsonb_array_length(s.state -> 'solved');
  else
    done := case when s.state ->> 'event' = 'agreed' then 1 else 0 end;
    waiting := 1 - done;
  end if;
  if done > 0 and waiting = 0 then
    update public.multiplayer_sessions set phase = 'reveal', phase_started_at = now(), phase_ends_at = now() + interval '6 seconds' where id = p_session;
    return true;
  end if;
  if now() >= s.phase_ends_at then
    if public.kv_coop_lose_heart(p_session, 'timeout') > 0 then
      update public.multiplayer_sessions set phase_started_at = now(), phase_ends_at = now() + interval '90 seconds' where id = p_session;
    end if;
    return true;
  end if;
  return false;
end;
$$;

-- ---------------------------------------------------------------- snapshot: everything one member may see right now
create or replace function public.kv_session_snapshot(p_session uuid, p_user uuid)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  s public.multiplayer_sessions;
  uid text := p_user::text;
  stage jsonb;
  qi integer;
  q jsonb;
  revealed boolean;
  v_coop jsonb;
  mine public.multiplayer_answers;
  target text;
begin
  select * into s from public.multiplayer_sessions where id = p_session;
  if not found or not exists (select 1 from public.multiplayer_players where session_id = p_session and user_id = p_user) then return null; end if;
  revealed := s.phase in ('reveal', 'finished');

  if s.status = 'active' and s.phase in ('question', 'reveal') then
    if s.mode = 'battle' then
      qi := s.round;
    else
      stage := s.state -> 'stages' -> s.round;
      qi := case when stage ->> 'kind' = 'council' then (stage -> 'q' ->> 0)::integer else (s.state -> 'assign' ->> uid)::integer end;
      select key into target from jsonb_each_text(s.state -> 'holders') where value = uid;
      v_coop := jsonb_build_object('stage', s.round, 'stages', jsonb_array_length(s.state -> 'stages'), 'kind', stage ->> 'kind',
        'solved', s.state -> 'solved', 'votes', s.state -> 'votes', 'event', s.state ->> 'event',
        -- Options this player (or the team) already got wrong.
        'out', case when stage ->> 'kind' = 'council' then s.state -> 'out' else coalesce(s.state -> 'wrong' -> uid, '[]'::jsonb) end,
        -- The clue I hold for a teammate, and the clue a teammate sent me (or whose holder is gone).
        'clueFor', case when target is null then null else jsonb_build_object('user', target, 'text', s.state -> 'clues' ->> target, 'sent', (s.state -> 'sent') ? target) end,
        'clueFrom', case when s.state -> 'holders' ->> uid is null then null else jsonb_build_object('user', s.state -> 'holders' ->> uid,
          'text', case when (s.state -> 'sent') ? uid or not exists (select 1 from public.kv_active_players(p_session) a where a.user_id::text = s.state -> 'holders' ->> uid)
                       then s.state -> 'clues' ->> uid end) end);
    end if;
    q := s.questions -> qi;
  end if;
  if s.mode = 'coop' and s.state ? 'hearts' then
    v_coop := coalesce(v_coop, '{}'::jsonb) || jsonb_build_object('hearts', (s.state ->> 'hearts')::integer, 'maxHearts', (s.state ->> 'maxHearts')::integer);
  end if;
  select * into mine from public.multiplayer_answers where session_id = p_session and round = s.round and user_id = p_user;

  return jsonb_build_object(
    'id', s.id, 'code', s.code, 'mode', s.mode, 'status', s.status, 'version', s.version, 'you', p_user, 'host', s.host_id,
    'adventure', jsonb_build_object('id', s.adventure_id, 'title', s.adventure_title, 'subject', s.subject),
    'questionCount', s.question_count, 'maxPlayers', s.max_players, 'round', s.round, 'rounds', jsonb_array_length(s.questions), 'phase', s.phase,
    'serverNow', now(), 'phaseStartedAt', s.phase_started_at, 'phaseEndsAt', s.phase_ends_at, 'outcome', s.outcome,
    'players', (select coalesce(jsonb_agg(public.kv_player_card(p.user_id) || jsonb_build_object(
        'ready', p.ready, 'connected', p.left_at is null and p.last_seen_at > now() - interval '25 seconds', 'left', p.left_at is not null,
        'answered', a.user_id is not null,
        -- The running score never includes the open round, so it cannot give away who was right.
        'score', case when s.status = 'finished' then p.score else (select coalesce(sum(x.points), 0) from public.multiplayer_answers x
                   where x.session_id = p_session and x.user_id = p.user_id and (revealed or x.round < s.round)) end,
        'correct', case when s.status = 'finished' then p.correct else (select count(*) from public.multiplayer_answers x
                   where x.session_id = p_session and x.user_id = p.user_id and x.correct and (revealed or x.round < s.round)) end,
        'lastCorrect', case when revealed then a.correct end, 'lastPoints', case when revealed then a.points end,
        'placement', p.placement, 'xp', p.xp_awarded, 'coins', p.coins_awarded) order by p.joined_at), '[]'::jsonb)
      from public.multiplayer_players p left join public.multiplayer_answers a on a.session_id = p.session_id and a.user_id = p.user_id and a.round = s.round
      where p.session_id = p_session and (p.left_at is null or s.status <> 'lobby')),
    'question', public.kv_public_question(q),
    'myAnswer', case when mine.user_id is null then null else jsonb_build_object('choice', mine.choice, 'text', mine.text_answer) end,
    'reveal', case when s.phase = 'reveal' and q is not null then jsonb_build_object('correctAnswerIndex', (q ->> 'correctAnswerIndex')::integer,
      'expected', public.kv_expected_answer(q), 'explanation', q ->> 'explanation') end,
    'coop', v_coop,
    'review', case when s.status = 'finished' then coalesce((
      select jsonb_agg(jsonb_build_object('question', s.questions -> a.question ->> 'question', 'expected', public.kv_expected_answer(s.questions -> a.question),
        'explanation', s.questions -> a.question ->> 'explanation', 'correct', a.correct) order by a.round)
      from public.multiplayer_answers a where a.session_id = p_session and a.user_id = p_user), '[]'::jsonb) end);
end;
$$;

-- Locks a session for a member and marks the member as here.
create or replace function public.kv_session_enter(p_session uuid)
returns public.multiplayer_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  s public.multiplayer_sessions;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  select * into s from public.multiplayer_sessions where id = p_session for update;
  if not found then raise exception 'session_not_found' using errcode = '22023'; end if;
  update public.multiplayer_players set last_seen_at = now() where session_id = p_session and user_id = uid and left_at is null;
  if not found then raise exception 'not_a_member' using errcode = '22023'; end if;
  return s;
end;
$$;

-- ---------------------------------------------------------------- RPCs: friends
create or replace function public.search_players(p_query text)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v text := btrim(coalesce(p_query, ''));
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if char_length(v) < 3 then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(public.kv_player_card(x.id) || jsonb_build_object('relation', public.kv_relation(uid, x.id)))
    from (select id from public.profiles
          where id <> uid and (player_code = upper(v)
            or (discoverable and username <> '' and lower(username) like replace(replace(replace(lower(v), '\', '\\'), '%', '\%'), '_', '\_') || '%'))
          order by (player_code = upper(v)) desc, char_length(username), username limit 10) x), '[]'::jsonb);
end;
$$;

create or replace function public.get_player_profile(p_user uuid)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  rel text;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  rel := public.kv_relation(uid, p_user);
  if rel = 'none' and not exists (select 1 from public.profiles where id = p_user and discoverable)
     and not exists (select 1 from public.multiplayer_players a join public.multiplayer_players b on b.session_id = a.session_id
                     where a.user_id = uid and b.user_id = p_user) then
    raise exception 'player_not_found' using errcode = '22023';
  end if;
  return (select public.kv_player_card(id) || jsonb_build_object('relation', rel, 'since', to_char(created_at, 'YYYY-MM'),
      'missions', (select count(*) from public.player_progress where user_id = p_user and completed),
      'achievements', coalesce((select jsonb_agg(achievement_type order by unlocked_at) from public.achievements where user_id = p_user), '[]'::jsonb),
      'wins', (select count(*) from public.multiplayer_players p join public.multiplayer_sessions s on s.id = p.session_id
               where p.user_id = p_user and s.mode = 'battle' and s.status = 'finished' and p.placement = 1))
    from public.profiles where id = p_user);
end;
$$;

create or replace function public.send_friend_request(p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  f public.friendships;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if p_user is null or p_user = uid or not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'player_not_found' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('kv_friend:' || least(uid, p_user) || greatest(uid, p_user), 0));
  select * into f from public.friendships where user_a = least(uid, p_user) and user_b = greatest(uid, p_user);
  if found and f.status = 'accepted' then return 'friends'; end if;
  if found and f.status = 'pending' and f.requested_by = uid then return 'outgoing'; end if;
  if found and f.status = 'pending' then
    update public.friendships set status = 'accepted', responded_at = now() where user_a = f.user_a and user_b = f.user_b;
    perform public.kv_notify('user:' || p_user, 'social');
    return 'friends';
  end if;
  -- Asking again after a refusal is silently ignored for a week.
  if found and f.requested_by = uid and f.responded_at > now() - interval '7 days' then return 'outgoing'; end if;
  if (select count(*) from public.friendships where requested_by = uid and created_at > now() - interval '1 hour') >= 20
     or (select count(*) from public.friendships where requested_by = uid and status = 'pending') >= 50 then
    raise exception 'too_many_requests' using errcode = '22023';
  end if;
  insert into public.friendships (user_a, user_b, requested_by) values (least(uid, p_user), greatest(uid, p_user), uid)
  on conflict (user_a, user_b) do update set status = 'pending', requested_by = uid, created_at = now(), responded_at = null;
  perform public.kv_notify('user:' || p_user, 'social');
  return 'outgoing';
end;
$$;

create or replace function public.respond_friend_request(p_user uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  update public.friendships set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where user_a = least(uid, p_user) and user_b = greatest(uid, p_user) and status = 'pending' and requested_by = p_user;
  if not found then raise exception 'request_not_found' using errcode = '22023'; end if;
  if p_accept then perform public.kv_notify('user:' || p_user, 'social'); end if;
  return case when p_accept then 'friends' else 'none' end;
end;
$$;

-- Removes a friend or takes back a request that was sent.
create or replace function public.remove_friend(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  delete from public.friendships where user_a = least(uid, p_user) and user_b = greatest(uid, p_user)
    and (status = 'accepted' or (status = 'pending' and requested_by = uid));
  if found then perform public.kv_notify('user:' || p_user, 'social'); end if;
end;
$$;

-- Friends, requests and invitations in one call. It also marks the player as online, so the game calls it about once a
-- minute while it is open.
create or replace function public.get_social()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  perform public.kv_ensure_profile(uid);
  update public.profiles set last_seen_at = now() where id = uid;
  return jsonb_build_object(
    'me', (select public.kv_player_card(uid) || jsonb_build_object('code', player_code, 'discoverable', discoverable) from public.profiles where id = uid),
    'friends', coalesce((
      select jsonb_agg(public.kv_player_card(p.id) || jsonb_build_object('online', coalesce(p.last_seen_at > now() - interval '150 seconds', false))
                       order by (coalesce(p.last_seen_at > now() - interval '150 seconds', false)) desc, lower(p.username))
      from public.friendships f join public.profiles p on p.id = case when f.user_a = uid then f.user_b else f.user_a end
      where uid in (f.user_a, f.user_b) and f.status = 'accepted'), '[]'::jsonb),
    'incoming', coalesce((
      select jsonb_agg(public.kv_player_card(f.requested_by) order by f.created_at desc) from public.friendships f
      where uid in (f.user_a, f.user_b) and f.status = 'pending' and f.requested_by <> uid), '[]'::jsonb),
    'outgoing', coalesce((
      select jsonb_agg(public.kv_player_card(case when f.user_a = uid then f.user_b else f.user_a end) order by f.created_at desc) from public.friendships f
      where f.requested_by = uid and (f.status = 'pending' or (f.status = 'declined' and f.responded_at > now() - interval '7 days'))), '[]'::jsonb),
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object('session', s.id, 'mode', s.mode, 'title', s.adventure_title, 'from', public.kv_player_card(i.from_user)) order by i.created_at desc)
      from public.multiplayer_invites i join public.multiplayer_sessions s on s.id = i.session_id
      where i.to_user = uid and s.status = 'lobby' and i.created_at > now() - interval '1 hour'), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- RPCs: sessions
create or replace function public.leave_session(p_session uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  s public.multiplayer_sessions;
  members integer;
  next_host uuid;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  select * into s from public.multiplayer_sessions where id = p_session for update;
  if not found then return; end if;
  update public.multiplayer_players set left_at = now(), ready = false where session_id = p_session and user_id = uid and left_at is null;
  if not found or s.status not in ('lobby', 'active') then return; end if;
  select count(*) into members from public.multiplayer_players where session_id = p_session and left_at is null;
  if members = 0 then
    update public.multiplayer_sessions set status = 'cancelled', phase = 'finished', ended_at = now() where id = p_session;
  else
    if s.host_id = uid then
      select user_id into next_host from public.multiplayer_players where session_id = p_session and left_at is null
      order by (last_seen_at > now() - interval '25 seconds') desc, joined_at limit 1;
      update public.multiplayer_sessions set host_id = next_host where id = p_session;
    end if;
    if s.status = 'active' and s.mode = 'battle' and members = 1 then perform public.kv_session_finish(p_session, 'done');
    else perform public.kv_session_advance(p_session); end if;
  end if;
  perform public.kv_session_changed(p_session);
end;
$$;

-- One session at a time: joining another one leaves the current one.
create or replace function public.kv_leave_others(p_user uuid, p_except uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in select p.session_id from public.multiplayer_players p join public.multiplayer_sessions s on s.id = p.session_id
           where p.user_id = p_user and p.left_at is null and s.status in ('lobby', 'active') and s.id is distinct from p_except loop
    perform public.leave_session(r.session_id);
  end loop;
end;
$$;

create or replace function public.kv_check_session_adventure(p_user uuid, p_adventure uuid)
returns public.adventures
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a public.adventures;
begin
  select * into a from public.adventures where id = p_adventure and (is_public or user_id = p_user);
  if not found then raise exception 'adventure_not_found' using errcode = '22023'; end if;
  return a;
end;
$$;

create or replace function public.create_session(p_mode text, p_adventure uuid, p_question_count integer default 7)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  a public.adventures;
  v_id uuid;
  v_code text;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if p_mode is null or p_mode not in ('coop', 'battle') then raise exception 'invalid_mode' using errcode = '22023'; end if;
  a := public.kv_check_session_adventure(uid, p_adventure);
  if (select count(*) from public.multiplayer_sessions where host_id = uid and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too_many_requests' using errcode = '22023';
  end if;
  perform public.kv_leave_others(uid);
  -- Housekeeping: rooms everybody walked away from, and old match details.
  update public.multiplayer_sessions set status = 'cancelled', phase = 'finished', ended_at = now()
   where status in ('lobby', 'active') and updated_at < now() - interval '2 hours';
  delete from public.multiplayer_sessions where ended_at < now() - interval '90 days';
  loop
    v_code := public.kv_random_code(6);
    exit when not exists (select 1 from public.multiplayer_sessions where code = v_code and status in ('lobby', 'active'));
  end loop;
  insert into public.multiplayer_sessions (code, mode, host_id, adventure_id, adventure_title, subject, question_count, max_players)
  values (v_code, p_mode, uid, a.id, a.title, a.subject, least(15, greatest(3, coalesce(p_question_count, 7))), case p_mode when 'coop' then 4 else 8 end)
  returning id into v_id;
  insert into public.multiplayer_players (session_id, user_id, ready) values (v_id, uid, true);
  return public.kv_session_snapshot(v_id, uid);
end;
$$;

create or replace function public.kv_join(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  s public.multiplayer_sessions;
  member public.multiplayer_players;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  select * into s from public.multiplayer_sessions where id = p_session for update;
  if not found or s.status not in ('lobby', 'active') then raise exception 'session_not_found' using errcode = '22023'; end if;
  select * into member from public.multiplayer_players where session_id = p_session and user_id = uid;
  if member.user_id is null or member.left_at is not null then
    if s.status <> 'lobby' then raise exception 'session_started' using errcode = '22023'; end if;
    if (select count(*) from public.multiplayer_players where session_id = p_session and left_at is null) >= s.max_players then
      raise exception 'session_full' using errcode = '22023';
    end if;
  end if;
  perform public.kv_ensure_profile(uid);
  perform public.kv_leave_others(uid, p_session);
  insert into public.multiplayer_players (session_id, user_id) values (p_session, uid)
  on conflict (session_id, user_id) do update set left_at = null, last_seen_at = now(),
    joined_at = case when public.multiplayer_players.left_at is null then public.multiplayer_players.joined_at else clock_timestamp() end;
  delete from public.multiplayer_invites where session_id = p_session and to_user = uid;
  perform public.kv_session_changed(p_session);
  return public.kv_session_snapshot(p_session, uid);
end;
$$;

create or replace function public.join_session(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  select id into v_id from public.multiplayer_sessions where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) and status in ('lobby', 'active');
  if v_id is null then raise exception 'session_not_found' using errcode = '22023'; end if;
  return public.kv_join(v_id);
end;
$$;

create or replace function public.invite_friend(p_session uuid, p_friend uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  s public.multiplayer_sessions;
begin
  s := public.kv_session_enter(p_session);
  if s.status <> 'lobby' then raise exception 'session_started' using errcode = '22023'; end if;
  if public.kv_relation(uid, p_friend) <> 'friends' then raise exception 'not_friends' using errcode = '22023'; end if;
  insert into public.multiplayer_invites (session_id, from_user, to_user) values (p_session, uid, p_friend)
  on conflict (session_id, to_user) do update set from_user = uid, created_at = now();
  perform public.kv_notify('user:' || p_friend, 'social');
end;
$$;

create or replace function public.respond_invite(p_session uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if not exists (select 1 from public.multiplayer_invites where session_id = p_session and to_user = uid) then raise exception 'session_not_found' using errcode = '22023'; end if;
  if p_accept then return public.kv_join(p_session); end if;
  delete from public.multiplayer_invites where session_id = p_session and to_user = uid;
  return null;
end;
$$;

-- Host, in the lobby: choose the adventure, the mode and the length. Everyone confirms again.
create or replace function public.configure_session(p_session uuid, p_mode text, p_adventure uuid, p_question_count integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  s public.multiplayer_sessions;
  a public.adventures;
begin
  s := public.kv_session_enter(p_session);
  if s.host_id is distinct from uid then raise exception 'host_only' using errcode = '22023'; end if;
  if s.status <> 'lobby' then raise exception 'session_started' using errcode = '22023'; end if;
  if p_mode is null or p_mode not in ('coop', 'battle') then raise exception 'invalid_mode' using errcode = '22023'; end if;
  if p_mode = 'coop' and (select count(*) from public.multiplayer_players where session_id = p_session and left_at is null) > 4 then
    raise exception 'session_full' using errcode = '22023';
  end if;
  a := public.kv_check_session_adventure(uid, p_adventure);
  update public.multiplayer_sessions set mode = p_mode, adventure_id = a.id, adventure_title = a.title, subject = a.subject,
    question_count = least(15, greatest(3, coalesce(p_question_count, 7))), max_players = case p_mode when 'coop' then 4 else 8 end where id = p_session;
  update public.multiplayer_players set ready = (user_id = uid) where session_id = p_session;
  perform public.kv_session_changed(p_session);
  return public.kv_session_snapshot(p_session, uid);
end;
$$;

create or replace function public.set_ready(p_session uuid, p_ready boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.multiplayer_sessions;
begin
  s := public.kv_session_enter(p_session);
  if s.status = 'lobby' then
    update public.multiplayer_players set ready = coalesce(p_ready, false) or user_id = s.host_id where session_id = p_session and user_id = auth.uid();
    perform public.kv_session_changed(p_session);
  end if;
  return public.kv_session_snapshot(p_session, auth.uid());
end;
$$;

create or replace function public.start_session(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  s public.multiplayer_sessions;
  n integer;
  qs jsonb;
  councils jsonb;
  stages jsonb := '[]'::jsonb;
  pairs integer;
  i integer;
  at integer := 0;
begin
  s := public.kv_session_enter(p_session);
  if s.host_id is distinct from uid then raise exception 'host_only' using errcode = '22023'; end if;
  if s.status <> 'lobby' then raise exception 'session_started' using errcode = '22023'; end if;
  -- Players who vanished from the lobby do not take part.
  update public.multiplayer_players p set left_at = now() where p.session_id = p_session and p.left_at is null
    and p.last_seen_at < now() - interval '60 seconds';
  select count(*) into n from public.multiplayer_players where session_id = p_session and left_at is null;
  if n < 2 then raise exception 'need_two_players' using errcode = '22023'; end if;
  if exists (select 1 from public.multiplayer_players where session_id = p_session and left_at is null and not ready and user_id <> s.host_id) then
    raise exception 'players_not_ready' using errcode = '22023';
  end if;
  perform public.kv_check_session_adventure(uid, s.adventure_id);

  if s.mode = 'battle' then
    qs := public.kv_pick_questions(s.adventure_id, s.question_count);
    if jsonb_array_length(qs) < 3 then raise exception 'not_enough_questions' using errcode = '22023'; end if;
  else
    -- Two rounds of: one question each, then one question for the council. Fewer when the adventure is small.
    qs := public.kv_pick_questions(s.adventure_id, 2 * n + 2);
    pairs := least(2, jsonb_array_length(qs) / n);
    if pairs = 0 then raise exception 'not_enough_questions' using errcode = '22023'; end if;
    -- Council questions need options to vote on: take them from the multiple-choice questions, hardest last.
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into councils from (
      select value, ord from jsonb_array_elements(qs) with ordinality e(value, ord)
      where coalesce(value ->> 'kind', 'mcq') = 'mcq' order by ord desc limit least(pairs, greatest(0, jsonb_array_length(qs) - pairs * n))) c;
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into qs from (
      select value, ord from jsonb_array_elements(qs) with ordinality e(value, ord) where not councils @> jsonb_build_array(value) order by ord limit pairs * n) k;
    for i in 1 .. pairs loop
      stages := stages || jsonb_build_object('kind', 'split', 'q', (select jsonb_agg(x) from generate_series(at, at + n - 1) x));
      at := at + n;
      if i <= jsonb_array_length(councils) then
        stages := stages || jsonb_build_object('kind', 'council', 'q', jsonb_build_array(pairs * n + i - 1));
      end if;
    end loop;
    qs := qs || councils;
  end if;

  update public.multiplayer_sessions set status = 'active', questions = qs, round = 0, phase = 'countdown', phase_started_at = now(),
    phase_ends_at = now() + interval '4 seconds', started_at = now(),
    state = case when s.mode = 'coop' then jsonb_build_object('stages', stages, 'hearts', n + 2, 'maxHearts', n + 2) else '{}'::jsonb end
  where id = p_session;
  delete from public.multiplayer_invites where session_id = p_session;
  perform public.kv_session_changed(p_session);
  return public.kv_session_snapshot(p_session, uid);
end;
$$;

-- The heartbeat (about every 8 seconds, and when a phase ends): "I am here" and "is it time to move on?".
create or replace function public.session_tick(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  was_away boolean;
begin
  select last_seen_at < now() - interval '25 seconds' into was_away from public.multiplayer_players where session_id = p_session and user_id = uid;
  perform public.kv_session_enter(p_session);
  if public.kv_session_advance(p_session) or was_away then perform public.kv_session_changed(p_session); end if;
  return public.kv_session_snapshot(p_session, uid);
end;
$$;

create or replace function public.submit_session_answer(p_session uuid, p_round integer, p_choice integer, p_text jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  s public.multiplayer_sessions;
  stage jsonb;
  qi integer;
  q jsonb;
  ok boolean;
  v_ms integer;
  v_total numeric;
  v_points integer := 0;
  v_votes jsonb;
  v_active integer;
  r record;
begin
  s := public.kv_session_enter(p_session);
  if public.kv_session_advance(p_session) then
    select * into s from public.multiplayer_sessions where id = p_session;
  end if;
  if s.status <> 'active' or s.phase <> 'question' or s.round <> p_round then
    -- Too late (or a repeat after a lost connection): no error, the snapshot shows where the match is now.
    perform public.kv_session_changed(p_session);
    return public.kv_session_snapshot(p_session, uid);
  end if;
  if p_text is not null and (jsonb_typeof(p_text) <> 'array' or length(p_text::text) > 2000) then raise exception 'invalid_answer' using errcode = '22023'; end if;
  v_ms := greatest(0, extract(epoch from now() - s.phase_started_at) * 1000)::integer;

  if s.mode = 'battle' then
    q := s.questions -> s.round;
    if p_choice is null or p_choice < 0 or p_choice > 3 then raise exception 'invalid_answer' using errcode = '22023'; end if;
    ok := public.kv_check_answer(q, p_choice, p_text);
    if ok then
      v_total := extract(epoch from s.phase_ends_at - s.phase_started_at) * 1000;
      v_points := 100 + greatest(0, floor(50 * (1 - v_ms / v_total)))::integer;
    end if;
    -- The first answer counts.
    insert into public.multiplayer_answers (session_id, round, user_id, question, choice, text_answer, correct, points, elapsed_ms)
    values (p_session, s.round, uid, s.round, p_choice, p_text, ok, v_points, v_ms) on conflict do nothing;

  else
    stage := s.state -> 'stages' -> s.round;
    if stage ->> 'kind' = 'split' then
      qi := (s.state -> 'assign' ->> uid::text)::integer;
      if qi is null or (s.state -> 'solved') ? uid::text then return public.kv_session_snapshot(p_session, uid); end if;
      q := s.questions -> qi;
      if p_choice is null or p_choice < 0 or p_choice > 3 or coalesce(s.state -> 'wrong' -> uid::text, '[]'::jsonb) @> to_jsonb(p_choice) and coalesce(q ->> 'kind', 'mcq') = 'mcq' then
        raise exception 'invalid_answer' using errcode = '22023';
      end if;
      ok := public.kv_check_answer(q, p_choice, p_text);
      insert into public.multiplayer_answers (session_id, round, user_id, question, choice, text_answer, correct, points, elapsed_ms)
      values (p_session, s.round, uid, qi, p_choice, p_text, ok, case when ok then 100 else 0 end, v_ms) on conflict do nothing;
      if ok then
        update public.multiplayer_sessions set state = jsonb_set(state, '{solved}', (state -> 'solved') || to_jsonb(uid::text)) || '{"event":"solved"}'::jsonb where id = p_session;
      else
        update public.multiplayer_sessions set state = jsonb_set(state, array['wrong', uid::text], coalesce(state -> 'wrong' -> uid::text, '[]'::jsonb) || to_jsonb(p_choice)) where id = p_session;
        perform public.kv_coop_lose_heart(p_session, 'wrong');
      end if;
    else
      qi := (stage -> 'q' ->> 0)::integer;
      q := s.questions -> qi;
      if p_choice is null or p_choice < 0 or p_choice > 3 or (s.state -> 'out') @> to_jsonb(p_choice) then raise exception 'invalid_answer' using errcode = '22023'; end if;
      update public.multiplayer_sessions set state = jsonb_set(state, array['votes', uid::text], to_jsonb(p_choice)) where id = p_session returning state -> 'votes' into v_votes;
      select count(*) into v_active from public.kv_active_players(p_session);
      -- The council speaks only when every connected player picked the same option.
      if (select count(*) from public.kv_active_players(p_session) a where v_votes ->> a.user_id::text = p_choice::text) = v_active then
        ok := public.kv_check_answer(q, p_choice, null);
        for r in select a.user_id from public.kv_active_players(p_session) a loop
          insert into public.multiplayer_answers (session_id, round, user_id, question, choice, correct, points, elapsed_ms)
          values (p_session, s.round, r.user_id, qi, p_choice, ok, case when ok then 100 else 0 end, v_ms) on conflict do nothing;
        end loop;
        if ok then
          update public.multiplayer_sessions set state = state || '{"event":"agreed"}'::jsonb where id = p_session;
        else
          update public.multiplayer_sessions set state = jsonb_set(state, '{out}', (state -> 'out') || to_jsonb(p_choice)) || '{"votes":{}}'::jsonb where id = p_session;
          perform public.kv_coop_lose_heart(p_session, 'council_wrong');
        end if;
      end if;
    end if;
  end if;
  perform public.kv_session_advance(p_session);
  perform public.kv_session_changed(p_session);
  return public.kv_session_snapshot(p_session, uid);
end;
$$;

-- Co-op: hand the clue I hold to the teammate who needs it.
create or replace function public.send_clue(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  s public.multiplayer_sessions;
  target text;
begin
  s := public.kv_session_enter(p_session);
  if s.status = 'active' and s.mode = 'coop' and s.phase = 'question' then
    select key into target from jsonb_each_text(s.state -> 'holders') where value = uid::text;
    if target is not null and not (s.state -> 'sent') ? target then
      update public.multiplayer_sessions set state = jsonb_set(state, '{sent}', (state -> 'sent') || to_jsonb(target)) || '{"event":"clue"}'::jsonb where id = p_session;
      perform public.kv_session_changed(p_session);
    end if;
  end if;
  return public.kv_session_snapshot(p_session, uid);
end;
$$;

-- After a restart or a lost connection: the session to return to, or null.
create or replace function public.get_active_session()
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  return (select public.kv_session_snapshot(s.id, uid) from public.multiplayer_players p join public.multiplayer_sessions s on s.id = p.session_id
          where p.user_id = uid and p.left_at is null and s.status in ('lobby', 'active') and s.updated_at > now() - interval '2 hours'
          order by p.joined_at desc limit 1);
end;
$$;

create or replace function public.get_match_stats()
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  return (
    with mine as (
      select s.*, p.placement, p.correct as my_correct, p.xp_awarded, (select count(*) from public.multiplayer_answers a where a.session_id = s.id and a.user_id = uid) as my_answers,
             (select count(*) from public.multiplayer_players o where o.session_id = s.id) as player_count
      from public.multiplayer_players p join public.multiplayer_sessions s on s.id = p.session_id
      where p.user_id = uid and p.left_at is null and s.status = 'finished')
    select jsonb_build_object(
      'battles', count(*) filter (where mode = 'battle'), 'wins', count(*) filter (where mode = 'battle' and placement = 1),
      'coop', count(*) filter (where mode = 'coop'), 'coopWon', count(*) filter (where mode = 'coop' and outcome = 'won'),
      'recent', coalesce((select jsonb_agg(jsonb_build_object('mode', mode, 'title', adventure_title, 'endedAt', ended_at, 'placement', placement, 'players', player_count,
                            'outcome', outcome, 'correct', my_correct, 'answered', my_answers, 'xp', xp_awarded) order by ended_at desc)
                          from (select * from mine order by ended_at desc limit 5) r), '[]'::jsonb)) from mine);
end;
$$;

-- ---------------------------------------------------------------- privileges
-- Nothing is callable unless it is granted here.
revoke execute on all functions in schema public from public, anon;
revoke execute on function public.kv_random_code(integer), public.kv_profile_code(), public.kv_can_access_topic(text), public.kv_notify(text, text, jsonb),
  public.kv_player_card(uuid), public.kv_relation(uuid, uuid), public.kv_public_question(jsonb), public.kv_expected_answer(jsonb),
  public.kv_pick_questions(uuid, integer, boolean), public.kv_active_players(uuid), public.kv_session_changed(uuid),
  public.kv_session_reward(uuid, uuid, integer, integer), public.kv_session_finish(uuid, text), public.kv_coop_clue(jsonb),
  public.kv_coop_begin_stage(uuid, integer), public.kv_coop_lose_heart(uuid, text), public.kv_round_seconds(jsonb), public.kv_session_advance(uuid),
  public.kv_session_snapshot(uuid, uuid), public.kv_session_enter(uuid), public.kv_leave_others(uuid, uuid), public.kv_check_session_adventure(uuid, uuid),
  public.kv_join(uuid) from authenticated;
grant execute on function public.kv_can_access_topic(text),
  public.search_players(text), public.get_player_profile(uuid), public.send_friend_request(uuid), public.respond_friend_request(uuid, boolean),
  public.remove_friend(uuid), public.get_social(), public.create_session(text, uuid, integer), public.join_session(text), public.leave_session(uuid),
  public.invite_friend(uuid, uuid), public.respond_invite(uuid, boolean), public.configure_session(uuid, text, uuid, integer), public.set_ready(uuid, boolean),
  public.start_session(uuid), public.session_tick(uuid), public.submit_session_answer(uuid, integer, integer, jsonb), public.send_clue(uuid),
  public.get_active_session(), public.get_match_stats() to authenticated;
