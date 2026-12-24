"""SQL tests for the learning analytics, AI tutor and multiplayer migrations (0009-0011).

Called by run_sql_tests.py, which passes itself in as `h` (User, psql, check, missions, ...).
"""
import json


def admin(h, sql):
    out = h.psql(sql).stdout.strip().splitlines()
    return out[-1] if out else ""


def service(h, query, expect_ok=True):
    return h.psql("set role service_role;\n" + query + ";", expect_ok=expect_ok)


def service_json(h, query):
    return json.loads(service(h, query).stdout.strip().splitlines()[-1])


def quoted(value):
    return "'" + json.dumps(value).replace("'", "''") + "'::jsonb"


# ---------------------------------------------------------------- learning analytics
def test_learning(h):
    print("learning analytics")
    u, other = h.User("Lina"), h.User("Omar")
    ms = list(h.missions())
    key, m, _ = ms[0]
    n = len(m["questions"])
    answers = h.correct_answers(m)
    answers[0] = (answers[0] + 1) % 4
    u.submit(key, answers)
    rows = u.value(f"select count(*) || ',' || count(*) filter (where correct) from public.question_results where user_id = '{u.id}'")
    h.check(rows == f"{n},{n - 1}", "a trigger stores one graded row per question")
    h.check(other.value("select count(*) from public.question_results") == "0", "learning history is private")
    other.fails(f"insert into public.question_results (user_id, source, source_id, item_index, correct) values ('{other.id}', 'mission', 'x', 0, true);", "permission denied")

    st = u.json("select public.get_learning_stats(28)")
    h.check(st["totals"]["answered"] == n and st["totals"]["correct"] == n - 1 and st["totals"]["active_days_week"] == 1, "dashboard totals")
    h.check(st["topics"][0]["topic"] == h.ADVENTURE["levels"][0]["title"], "topics are the level titles")
    h.check(st["open_mistakes"] == 1, "a wrong answer is an open mistake")
    h.check(st["topics"][0]["state"] == ("new" if n < 5 else "learning"), "few answers are not judged")

    mistakes = u.json("select public.get_my_mistakes(10)")
    h.check(len(mistakes) == 1 and mistakes[0]["question"]["question"] == m["questions"][0]["question"], "mistakes return the question")
    item = {"adventure_id": h.STARTER, "mission_key": key, "question_index": 0, "choice": m["questions"][0]["correctAnswerIndex"]}
    xp = u.value(f"select total_xp from public.profiles where id = '{u.id}'")
    r = u.json(f"select public.submit_review('review-0001', {quoted([item])})")
    h.check(r["correct"] == 1 and u.json("select public.get_learning_stats()")["open_mistakes"] == 0, "a right answer in a review clears the mistake")
    h.check(u.json(f"select public.submit_review('review-0001', {quoted([item])})")["duplicate"], "a repeated review is ignored")
    h.check(u.value(f"select total_xp from public.profiles where id = '{u.id}'") == xp, "reviews give no XP")
    u.fails(f"select public.submit_review('review-0002', {quoted([dict(item, mission_key='L9-M9')])});", "unknown mission")

    # Adaptive difficulty: only whole blocks of 8 answers move it.
    def feed(user, results, subject="Physics"):
        base = int(admin(h, "select count(*) from public.question_results"))
        values = ",".join(f"('{user.id}', 'practice', 'feed{base}', {i}, '{subject}', 'Motion', {str(ok).lower()}, now() + interval '{base + i} milliseconds')" for i, ok in enumerate(results))
        h.psql(f"insert into public.question_results (user_id, source, source_id, item_index, subject, topic, correct, answered_at) values {values};")

    def level():
        return int(admin(h, f"select public.kv_adaptive_level('{other.id}', 'physics', 'Medium');"))

    h.check(level() == 3, "difficulty starts at the adventure's own")
    feed(other, [False])
    h.check(level() == 3, "one wrong answer changes nothing")
    feed(other, [True] * 7)
    h.check(level() == 4, "7 of 8 right: one step up")
    feed(other, [True] * 7)
    h.check(level() == 4, "an unfinished block changes nothing")
    feed(other, [True] + [False] * 5 + [True] * 3)
    h.check(level() == 4, "8/8 goes up, then 3/8 comes back down")
    feed(other, [False] * 40)
    h.check(level() == 1, "difficulty never drops below 1")
    state = other.json("select public.get_learning_stats()")["topics"][0]["state"]
    h.check(state == "weak", "a topic with many wrong answers is weak")
    # A long history: the level may only move when a block of 8 is complete, whatever the last answers were.
    feed(other, [i % 16 < 10 for i in range(500 - int(admin(h, f"select count(*) from public.question_results where user_id = '{other.id}' and lower(subject) = 'physics'")))])
    moved, last = [], level()
    for i in range(501, 525):
        feed(other, [i % 2 == 0 or i > 512])
        now = level()
        if now != last:
            moved.append(i)
        last = now
    h.check(moved and all(i % 8 == 0 for i in moved), f"after 500 answers only a complete block moves the level {moved}")
    h.check(int(admin(h, f"select public.kv_adaptive_level('{other.id}', 'physics', 'Hard');")) == last, "a harder adventure does not move the level by itself")

    # Attempts from before the migration are back-filled by the same function.
    h.psql(f"delete from public.question_results where user_id = '{u.id}'; select public.kv_log_attempt(a) from public.mission_attempts a where user_id = '{u.id}';")
    h.check(u.json("select public.get_learning_stats()")["totals"]["answered"] == n, "back-fill rebuilds the history")


# ---------------------------------------------------------------- tutor
def test_tutor(h):
    print("AI tutor")
    a, b = h.User("Tia"), h.User("Tom")
    key, m, _ = next(iter(h.missions()))
    wrong = h.wrong_answers(m)
    a.submit(key, wrong)

    begin = "select public.kv_tutor_begin('{}', {}, {}, {}, {})"
    first = service_json(h, begin.format(a.id, 3, 1, 10, 100))
    h.check(first["used"] == 1 and first["limit"] == 3, "a request is reserved")
    service(h, begin.format(a.id, 3, 1, 10, 100))
    service(h, begin.format(a.id, 3, 1, 10, 100))
    r = service(h, begin.format(a.id, 3, 1, 10, 100), expect_ok=False)
    h.check("rate_limited" in r.stderr, "daily limit")
    service(h, f"select public.kv_tutor_refund('{first['id']}')")
    h.check(service_json(h, begin.format(a.id, 3, 1, 10, 100))["used"] == 3, "a failed request is refunded")
    h.psql(f"update auth.users set is_anonymous = true where id = '{b.id}';")
    service(h, begin.format(b.id, 50, 1, 10, 100))
    h.check("rate_limited" in service(h, begin.format(b.id, 50, 1, 10, 100), expect_ok=False).stderr, "guests have a lower limit")
    c = h.User("Cem")
    h.check("tutor_busy" in service(h, begin.format(c.id, 50, 10, 10, 4), expect_ok=False).stderr, "global limit protects against many new guests")
    service(h, begin.format(c.id, 50, 10, 1, 100))
    h.check("slow_down" in service(h, begin.format(c.id, 50, 10, 1, 100), expect_ok=False).stderr, "per-minute limit")
    a.fails(begin.format(a.id, 999, 999, 999, 999) + ";", "permission denied")

    ctx = service_json(h, f"select public.kv_tutor_context('{a.id}', '{h.STARTER}', null, '{key}', 0)")
    h.check(ctx["adventure"]["subject"] == h.ADVENTURE["subject"] and ctx["level"]["index"] == 0, "context: adventure and level")
    h.check(ctx["openMistakes"] == len(wrong) and len(ctx["mistakes"]) > 0 and ctx["question"]["question"] == m["questions"][0]["question"], "context: mistakes and the question")
    dump = json.dumps(ctx)
    h.check(a.id not in dump and "Tia" not in dump, "context has no name or user id")
    a.fails(f"select public.kv_tutor_context('{b.id}', '{h.STARTER}');", "permission denied")

    adv = json.dumps(dict(h.ADVENTURE, id=None)).replace("'", "''")
    private = admin(h, f"select public.kv_store_adventure('{b.id}', '{adv}'::jsonb);")
    h.check(service(h, f"select public.kv_tutor_context('{a.id}', '{private}') is null").stdout.strip().endswith("t"), "no context for somebody else's adventure")

    save = "select public.kv_tutor_save('{}', {}, '{}', 'hint', 'Help', 'Think about switches', '{{}}'::jsonb, '{}')"
    ref = f"{h.STARTER}:{key}:0"
    conv = service(h, save.format(a.id, "null", h.STARTER, ref)).stdout.strip().splitlines()[-1]
    again = service(h, save.format(a.id, f"'{conv}'", h.STARTER, ref)).stdout.strip().splitlines()[-1]
    h.check(conv == again, "messages continue the conversation")
    ctx = service_json(h, f"select public.kv_tutor_context('{a.id}', '{h.STARTER}', '{conv}', '{key}', 0)")
    h.check(ctx["hintsUsed"] == 2 and len(ctx["messages"]) == 4, "hints are counted and history is loaded")
    stolen = service(h, save.format(b.id, f"'{conv}'", h.STARTER, ref)).stdout.strip().splitlines()[-1]
    h.check(stolen != conv, "another player's conversation id starts a new conversation")
    h.check(a.value("select count(*) from public.tutor_messages") == "4" and b.value(f"select count(*) from public.tutor_messages where conversation_id = '{conv}'") == "0", "conversations are private")
    a.fails(f"insert into public.tutor_messages (conversation_id, user_id, role, mode, body) values ('{conv}', '{a.id}', 'tutor', 'ask', 'x');", "permission denied")
    b.sql(f"delete from public.tutor_conversations where id = '{conv}';")
    h.check(a.value("select count(*) from public.tutor_conversations") == "1", "players cannot delete somebody else's conversation")
    a.sql(f"delete from public.tutor_conversations where id = '{conv}';")
    h.check(a.value("select count(*) from public.tutor_messages") == "0", "players can delete their own conversation")

    pid = service(h, f"select public.kv_tutor_save_practice('{a.id}', '{h.STARTER}', 'Bits', 2, {quoted(m['questions'][:2])})").stdout.strip().splitlines()[-1]
    a.fails("select * from public.tutor_practice;", "permission denied")
    b.fails(f"select public.submit_tutor_practice('{pid}', '{{0,0}}');", "unknown practice")
    xp = a.value(f"select total_xp from public.profiles where id = '{a.id}'")
    right = ",".join(str(q["correctAnswerIndex"]) for q in m["questions"][:2])
    res = a.json(f"select public.submit_tutor_practice('{pid}', '{{{right}}}')")
    h.check(res["correct"] == 2 and a.json(f"select public.submit_tutor_practice('{pid}', '{{0,0}}')")["duplicate"], "practice is graded once")
    h.check(a.value(f"select total_xp from public.profiles where id = '{a.id}'") == xp, "practice gives no XP")
    h.check(a.value("select count(*) from public.question_results where source = 'practice' and topic = 'Bits'") == "2", "practice counts for mastery")


# ---------------------------------------------------------------- friends
def test_friends(h):
    print("friends")
    a, b, c = h.User("Amira"), h.User("Bilal"), h.User("Chloe_1")
    codes = [admin(h, f"select player_code from public.profiles where id = '{u.id}';") for u in (a, b)]
    h.check(len(set(codes)) == 2 and all(len(x) == 8 for x in codes), "every player gets a random code")
    found = a.json("select public.search_players('bil')")
    h.check([p["username"] for p in found] == ["Bilal"] and set(found[0]) == {"id", "username", "avatar", "level", "relation"}, "search shows only the public card")
    h.check(a.json("select public.search_players('%%%')") == [] and a.json("select public.search_players('bi')") == [], "wildcards and short searches find nothing")
    h.check([p["username"] for p in a.json("select public.search_players('chloe_')")] == ["Chloe_1"], "underscore is a normal character")
    b.sql(f"update public.profiles set discoverable = false where id = '{b.id}';")
    h.check(a.json("select public.search_players('bilal')") == [], "hidden players are not found by name")
    h.check(a.json(f"select public.search_players('{codes[1].lower()}')")[0]["id"] == b.id, "but their code works")
    a.fails(f"update public.profiles set player_code = 'AAAAAAAA' where id = '{a.id}';", "permission denied")
    h.check(a.value(f"select count(*) from public.profiles where id = '{b.id}'") == "0", "other profiles stay unreadable")

    h.check(a.value(f"select public.send_friend_request('{b.id}')") == "outgoing", "request sent")
    h.check(a.value(f"select public.send_friend_request('{b.id}')") == "outgoing", "sending twice is harmless")
    h.check([p["id"] for p in b.json("select public.get_social()")["incoming"]] == [a.id], "the other player sees it")
    a.fails(f"select public.respond_friend_request('{b.id}', true);", "request_not_found")
    c.fails(f"select public.respond_friend_request('{a.id}', true);", "request_not_found")
    b.sql(f"select public.respond_friend_request('{a.id}', false);")
    h.check(a.value(f"select public.send_friend_request('{b.id}')") == "outgoing" and b.json("select public.get_social()")["incoming"] == [], "asking again after a refusal does not reach the player")
    h.check(b.value(f"select public.send_friend_request('{a.id}')") == "outgoing", "the player who refused can still ask")
    h.check(a.value(f"select public.send_friend_request('{b.id}')") == "friends", "two requests make a friendship")
    s = a.json("select public.get_social()")
    h.check(s["friends"][0]["id"] == b.id and s["friends"][0]["online"] is True, "friend list with online status")
    h.psql(f"update public.profiles set last_seen_at = now() - interval '10 minutes' where id = '{b.id}';")
    h.check(a.json("select public.get_social()")["friends"][0]["online"] is False, "offline after a while")
    prof = a.json(f"select public.get_player_profile('{b.id}')")
    h.check("coins" not in prof and "email" not in prof and prof["relation"] == "friends", "public profile has no private data")
    c.fails(f"select public.get_player_profile('{b.id}');", "player_not_found")
    a.sql(f"select public.remove_friend('{b.id}');")
    h.check(b.json("select public.get_social()")["friends"] == [], "removing works for both")
    a.fails(f"select public.send_friend_request('{a.id}');", "player_not_found")
    a.fails("select * from public.friendships;", "permission denied")


# ---------------------------------------------------------------- sessions
def rewind(h, sid):
    """Makes the current phase end now."""
    h.psql(f"update public.multiplayer_sessions set phase_started_at = phase_started_at - interval '1 hour', phase_ends_at = now() - interval '5 seconds' where id = '{sid}';")


def questions(h, sid):
    return json.loads(admin(h, f"select questions from public.multiplayer_sessions where id = '{sid}';"))


def assert_no_answers(h, snap, name):
    text = json.dumps(snap)
    h.check("correctAnswerIndex" not in text and "explanation" not in text and '"_mission"' not in text, name)


def test_battle(h):
    print("quiz battle")
    a, b, c = h.User("Ana"), h.User("Ben"), h.User("Cal")
    s = a.json(f"select public.create_session('battle', '{h.STARTER}', 3)")
    sid = s["id"]
    h.check(len(s["code"]) == 6 and s["status"] == "lobby" and s["host"] == a.id, "host opens a room with a code")
    a.fails(f"select public.start_session('{sid}');", "need_two_players")
    b.fails("select public.join_session('ZZZZZZ');", "session_not_found")
    j = b.json(f"select public.join_session('{s['code'][:3].lower()}-{s['code'][3:].lower()}')")
    h.check(len(j["players"]) == 2, "joining by code (any case, with a dash)")
    a.fails(f"select public.start_session('{sid}');", "players_not_ready")
    b.fails(f"select public.start_session('{sid}');", "host_only")
    b.fails(f"select public.configure_session('{sid}', 'battle', '{h.STARTER}', 5);", "host_only")
    b.sql(f"select public.set_ready('{sid}', true);")
    s = a.json(f"select public.start_session('{sid}')")
    h.check(s["phase"] == "countdown" and s["question"] is None and s["rounds"] == 3, "the match starts with a countdown")
    c.fails(f"select public.join_session('{s['code']}');", "session_started")
    c.fails(f"select public.session_tick('{sid}');", "not_a_member")
    for t in ("multiplayer_sessions", "multiplayer_answers", "multiplayer_players"):
        a.fails(f"select * from public.{t};", "permission denied")
    h.check(a.json(f"select public.session_tick('{sid}')")["phase"] == "countdown", "a client cannot skip the countdown")

    qs = questions(h, sid)
    orig = {q["question"]: q for _, m, _ in h.missions() for q in m["questions"]}
    h.check(all(q["options"][q["correctAnswerIndex"]] == orig[q["question"]]["options"][orig[q["question"]]["correctAnswerIndex"]] for q in qs), "shuffled options keep the right answer")
    for rnd in range(3):
        rewind(h, sid)
        s = b.json(f"select public.session_tick('{sid}')")
        h.check(s["phase"] == "question" and s["round"] == rnd, f"round {rnd + 1} opens for everyone")
        assert_no_answers(h, s, "the open question has no answer in it")
        right = qs[rnd]["correctAnswerIndex"]
        known = next(p for p in s["players"] if p["id"] == a.id)["score"]
        s = a.json(f"select public.submit_session_answer('{sid}', {rnd}, {right})")
        me = next(p for p in s["players"] if p["id"] == a.id)
        h.check(s["phase"] == "question" and me["answered"] and me["score"] == known and me["lastCorrect"] is None, "nobody learns the result while the round is open")
        s = a.json(f"select public.submit_session_answer('{sid}', {rnd}, {(right + 1) % 4})")
        h.check(s["myAnswer"]["choice"] == right, "the first answer counts")
        s = b.json(f"select public.submit_session_answer('{sid}', {rnd}, {(right + 1) % 4})")
        h.check(s["phase"] == "reveal" and s["reveal"]["correctAnswerIndex"] == right and s["reveal"]["explanation"], "the round closes when everyone answered")
        late = b.json(f"select public.submit_session_answer('{sid}', {rnd}, {right})")
        h.check(late["myAnswer"]["choice"] == (right + 1) % 4, "answers after the reveal are ignored")
    before = [int(admin(h, f"select total_xp from public.profiles where id = '{u.id}';")) for u in (a, b)]
    rewind(h, sid)
    s = a.json(f"select public.session_tick('{sid}')")
    pa, pb = (next(p for p in s["players"] if p["id"] == u.id) for u in (a, b))
    h.check(s["status"] == "finished" and pa["placement"] == 1 and pb["placement"] == 2 and 300 <= pa["score"] <= 450 and pb["score"] == 0, "final ranking")
    h.check(pa["xp"] == 27 and pa["coins"] == 16 and pb["xp"] == 0, "server-side rewards: 3 x 4 + 15 XP for the winner")
    a.sql(f"select public.session_tick('{sid}'); select public.session_tick('{sid}');")
    after = [int(admin(h, f"select total_xp from public.profiles where id = '{u.id}';")) for u in (a, b)]
    h.check([y - x for x, y in zip(before, after)] == [27, 0], "rewards are paid exactly once")
    h.check(len(s["review"]) == 3 and s["review"][0]["explanation"], "the result has a review")
    h.check(b.value("select count(*) from public.question_results where source = 'battle' and not correct") == "3", "battle answers feed the learning history")
    st = a.json("select public.get_match_stats()")
    h.check(st["battles"] == 1 and st["wins"] == 1 and st["recent"][0]["placement"] == 1, "match statistics")

    # Daily cap: 150 XP from matches in 24 hours.
    h.psql(f"update public.multiplayer_players set xp_awarded = 140 where session_id = '{sid}' and user_id = '{a.id}';")
    s = a.json(f"select public.create_session('battle', '{h.STARTER}', 3)")
    sid = s["id"]
    b.sql(f"select public.join_session('{s['code']}'); select public.set_ready('{sid}', true);")
    a.sql(f"select public.start_session('{sid}');")
    qs = questions(h, sid)
    for rnd in range(3):
        rewind(h, sid)
        a.sql(f"select public.session_tick('{sid}'); select public.submit_session_answer('{sid}', {rnd}, {qs[rnd]['correctAnswerIndex']});")
        # Ben is silent: the clock closes the round.
        rewind(h, sid)
        s = a.json(f"select public.session_tick('{sid}')")
        h.check(s["phase"] == "reveal", "a silent player does not block the round")
    rewind(h, sid)
    s = a.json(f"select public.session_tick('{sid}')")
    pa = next(p for p in s["players"] if p["id"] == a.id)
    h.check(pa["placement"] == 1 and pa["xp"] == 10, "no winner's bonus without an opponent who plays, and the daily cap holds")


def test_session_changes(h):
    print("host changes, disconnects, invitations")
    a, b, c = h.User("Hana"), h.User("Ivo"), h.User("Jun")
    s = a.json(f"select public.create_session('coop', '{h.STARTER}', 7)")
    sid = s["id"]
    a.fails(f"select public.invite_friend('{sid}', '{b.id}');", "not_friends")
    a.sql(f"select public.send_friend_request('{b.id}');")
    b.sql(f"select public.send_friend_request('{a.id}');")
    n = int(admin(h, "select count(*) from realtime.messages;"))
    a.sql(f"select public.invite_friend('{sid}', '{b.id}');")
    h.check(admin(h, f"select topic from realtime.messages where id > {n} limit 1;") == f"user:{b.id}", "the friend is notified on a private channel")
    inv = b.json("select public.get_social()")["invites"]
    h.check(inv[0]["session"] == sid and inv[0]["from"]["username"] == "Hana", "invitation received")
    c.fails(f"select public.respond_invite('{sid}', true);", "session_not_found")
    h.check(len(b.json(f"select public.respond_invite('{sid}', true)")["players"]) == 2, "accepting joins without a code")
    c.sql(f"select public.join_session('{s['code']}');")
    a.sql(f"select public.leave_session('{sid}');")
    h.check(b.json(f"select public.session_tick('{sid}')")["host"] == b.id, "the host role moves on")
    h.check(b.json("select public.get_active_session()")["id"] == sid and a.value("select coalesce(public.get_active_session()::text, 'none')") == "none", "a member can return after a restart")
    d = c.json(f"select public.create_session('battle', '{h.STARTER}')")
    h.check([p["id"] for p in b.json(f"select public.session_tick('{sid}')")["players"]] == [b.id], "opening another room leaves the first one")
    b.sql(f"select public.leave_session('{sid}');")
    h.check(admin(h, f"select status from public.multiplayer_sessions where id = '{sid}';") == "cancelled", "an empty room closes")
    adv = json.dumps(dict(h.ADVENTURE, id=None)).replace("'", "''")
    private = admin(h, f"select public.kv_store_adventure('{b.id}', '{adv}'::jsonb);")
    c.fails(f"select public.configure_session('{d['id']}', 'coop', '{private}', 7);", "adventure_not_found")

    def topic(user, t):
        return user.sql(f"select set_config('realtime.topic', '{t}', false); insert into realtime.messages (topic, extension, event) values ('{t}', 'broadcast', 'pos');", expect_ok=False).returncode == 0
    h.check(topic(c, f"session:{d['id']}"), "members may broadcast in their session")
    h.check(not topic(b, f"session:{d['id']}"), "others may not")
    h.check(not topic(c, f"user:{c.id}"), "personal channels are written by the server only")

    # Battle: the other player leaves, the match ends at once.
    a.sql(f"select public.join_session('{d['code']}'); select public.set_ready('{d['id']}', true);")
    c.sql(f"select public.start_session('{d['id']}');")
    c.sql(f"select public.leave_session('{d['id']}');")
    s = a.json(f"select public.session_tick('{d['id']}')")
    h.check(s["status"] == "finished" and all(p["xp"] == 0 for p in s["players"]), "leaving ends a two-player battle without rewards")


def test_coop(h):
    print("co-op mission")
    users = [h.User(n) for n in ("Nora", "Paul", "Rita")]
    a, b, c = users
    s = a.json(f"select public.create_session('coop', '{h.STARTER}')")
    sid = s["id"]
    for u in (b, c):
        u.sql(f"select public.join_session('{s['code']}'); select public.set_ready('{sid}', true);")
    a.sql(f"select public.start_session('{sid}');")
    qs = questions(h, sid)
    h.check(len(qs) == 8, "3 players: two rounds of 3 questions and 2 council questions")

    def tick(u):
        return u.json(f"select public.session_tick('{sid}')")

    def answer(u, stage, choice):
        return u.json(f"select public.submit_session_answer('{sid}', {stage}, {choice})")

    rewind(h, sid)
    snaps = [tick(u) for u in users]
    h.check(len({x["question"]["question"] for x in snaps}) == 3, "every player gets a different question")
    for x in snaps:
        assert_no_answers(h, x, "no answer in the snapshot")
    h.check(snaps[0]["coop"]["hearts"] == 5 and snaps[0]["coop"]["kind"] == "split", "the team shares 5 hearts")
    h.check(snaps[0]["coop"]["clueFor"]["user"] == c.id and snaps[0]["coop"]["clueFrom"] == {"user": b.id, "text": None}, "each player holds a clue for a teammate")
    s = b.json(f"select public.send_clue('{sid}')")
    s = tick(a)
    mine = next(q for q in qs if q["question"] == s["question"]["question"])
    right = mine["options"][mine["correctAnswerIndex"]]
    h.check(s["coop"]["clueFrom"]["text"].startswith("It is not") and f'"{right}"' not in s["coop"]["clueFrom"]["text"], "a sent clue rules out wrong options only")

    def correct(u):
        x = tick(u)
        return next(q for q in qs if q["question"] == x["question"]["question"])["correctAnswerIndex"]
    w = (correct(a) + 1) % 4
    s = answer(a, 0, w)
    h.check(s["coop"]["hearts"] == 4 and s["coop"]["out"] == [w], "a wrong answer costs the team a heart")
    a.fails(f"select public.submit_session_answer('{sid}', 0, {w});", "invalid_answer")
    answer(a, 0, correct(a))
    s = answer(b, 0, correct(b))
    h.check(s["phase"] == "question" and len(s["coop"]["solved"]) == 2, "the gate stays closed until everyone solved theirs")
    s = answer(c, 0, correct(c))
    h.check(s["phase"] == "reveal", "then it opens")

    rewind(h, sid)
    snaps = [tick(u) for u in users]
    h.check(snaps[0]["coop"]["kind"] == "council" and len({x["question"]["question"] for x in snaps}) == 1, "council: one question for all")
    right = correct(a)
    w = (right + 1) % 4
    answer(a, 1, right)
    s = answer(b, 1, w)
    h.check(s["coop"]["votes"] == {a.id: right, b.id: w} and s["phase"] == "question", "votes are visible to the team")
    s = answer(c, 1, right)
    h.check(s["phase"] == "question", "no decision without agreement")
    s = answer(b, 1, right)
    h.check(s["phase"] == "reveal" and s["coop"]["hearts"] == 4, "agreement on the right answer opens the gate")

    # Paul loses the connection: the others go on, and the clue he holds is released.
    rewind(h, sid)
    tick(a)
    h.psql(f"update public.multiplayer_players set last_seen_at = now() - interval '1 minute' where session_id = '{sid}' and user_id = '{b.id}';")
    h.check(tick(a)["coop"]["clueFrom"]["text"] is not None, "a missing teammate's clue is released")
    answer(a, 2, correct(a))
    s = answer(c, 2, correct(c))
    h.check(s["phase"] == "reveal", "a disconnected player does not block the team")
    rewind(h, sid)
    s = tick(b)
    h.check(s["coop"]["kind"] == "council" and all(p["connected"] for p in s["players"]), "the player comes back into the running mission")
    w = (correct(a) + 1) % 4
    for u in users:
        s = answer(u, 3, w)
    h.check(s["coop"]["hearts"] == 3 and s["coop"]["out"] == [w] and s["coop"]["votes"] == {}, "agreeing on a wrong answer costs a heart and rules it out")
    r = correct(a)
    for u in users:
        s = answer(u, 3, r)
    rewind(h, sid)
    s = tick(c)
    h.check(s["status"] == "finished" and s["outcome"] == "won" and {p["xp"] for p in s["players"]} == {35}, "the whole team gets the same reward: 20 + 5 per heart")

    # Losing: timeouts take the hearts.
    s = a.json(f"select public.create_session('coop', '{h.STARTER}')")
    sid = s["id"]
    b.sql(f"select public.join_session('{s['code']}'); select public.set_ready('{sid}', true);")
    a.sql(f"select public.start_session('{sid}');")
    rewind(h, sid)
    a.sql(f"select public.session_tick('{sid}');")
    for left in (3, 2, 1, 0):
        rewind(h, sid)
        s = a.json(f"select public.session_tick('{sid}')")
        h.check(s["coop"]["hearts"] == left, f"running out of time costs a heart ({left} left)")
    h.check(s["status"] == "finished" and s["outcome"] == "lost" and all(p["xp"] == 0 for p in s["players"]), "no hearts left: the mission is lost")


def test_small_and_typed(h):
    print("small and typed adventures")
    a, b = h.User("Sara"), h.User("Theo")
    q = {"kind": "code_completion", "skill": "code", "question": "Complete the loop", "template": "for i in ___(5):", "answers": [["range"]], "options": [], "correctAnswerIndex": -1, "explanation": "range", "difficulty": "Easy"}
    speak = {"kind": "speaking", "skill": "speaking", "question": "Say it", "template": "Bonjour", "answers": [["Bonjour"]], "options": [], "correctAnswerIndex": -1, "explanation": "x", "difficulty": "Easy"}
    adv = {"title": "Tiny", "subject": "Python", "category": "programming", "levels": [{"id": 1, "title": "L", "missions": [{"id": 1, "title": "M", "questions": [dict(q, question=f"Q{i}") for i in range(4)] + [speak]}]}]}
    aid = admin(h, f"select public.kv_store_adventure('{a.id}', {quoted(adv)});")
    s = a.json(f"select public.create_session('coop', '{aid}')")
    sid = s["id"]
    b.sql(f"select public.join_session('{s['code']}'); select public.set_ready('{sid}', true);")
    a.sql(f"select public.start_session('{sid}');")
    h.check(len(questions(h, sid)) == 4 and "Bonjour" not in json.dumps(questions(h, sid)), "speaking exercises are left out, code-only adventures have no council")
    rewind(h, sid)
    s = b.json(f"select public.session_tick('{sid}')")
    h.check(s["question"]["blanks"] == 1 and "range" not in json.dumps(s), "typed question without its answer")
    s = a.json(f"select public.send_clue('{sid}')")
    s = b.json(f"select public.session_tick('{sid}')")
    h.check('starts with "r" and has 5 characters' in s["coop"]["clueFrom"]["text"], "typed clues describe the word")
    s = b.json(f"select public.submit_session_answer('{sid}', 0, 0, '[\" range \"]'::jsonb)")
    h.check(s["coop"]["solved"] == [b.id], "typed answers are graded like in missions")


def run(h):
    test_learning(h)
    test_tutor(h)
    test_friends(h)
    test_battle(h)
    test_session_changes(h)
    test_coop(h)
    test_small_and_typed(h)
