#!/usr/bin/env python3
"""Integration tests for the KNOWVERSE SQL migrations on a local PostgreSQL server.

Creates a throwaway database, loads mock_supabase.sql (auth schema + API roles), applies every
migration in order, then plays through the starter adventure as several users and checks
grading, rewards, unlock order, RLS and privileges.

Usage (as a user that can create databases, e.g. postgres):
    python3 Backend/supabase/tests/run_sql_tests.py [--keep]
"""
import json
import os
import subprocess
import sys
import uuid

import expansion_tests

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
MIGRATIONS = os.path.join(HERE, "..", "migrations")
DB = "knowverse_test"
STARTER = "00000000-0000-4000-8000-000000000001"

ADVENTURE = json.load(open(os.path.join(ROOT, "Assets", "Resources", "Knowverse", "StarterAdventure.json"), encoding="utf-8"))


def psql(sql, db=DB, expect_ok=True):
    r = subprocess.run(["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-At", "-d", db],
                       input=sql, capture_output=True, text=True)
    if expect_ok and r.returncode != 0:
        raise RuntimeError(f"psql failed:\n{r.stderr}\n--- SQL ---\n{sql[:2000]}")
    return r


def setup(strict):
    psql(f"drop database if exists {DB};", db="postgres")
    psql(f"create database {DB};", db="postgres")
    psql(open(os.path.join(HERE, "mock_supabase.sql")).read())
    if strict:
        psql(open(os.path.join(HERE, "strict_privileges.sql")).read())
    for name in sorted(os.listdir(MIGRATIONS)):
        if name.endswith(".sql"):
            psql(open(os.path.join(MIGRATIONS, name), encoding="utf-8").read())
            print("  applied", name)


# ------------------------------------------------------------------ independent reference implementation (Python)
def question_xp(q):
    xp = q.get("xpReward") or 0
    if xp <= 0:
        xp = {"Easy": 10, "Hard": 30}.get(q.get("difficulty"), 20)
    return min(50, max(5, xp))


def round_half_away(x):
    return int(x + 0.5) if x >= 0 else -int(-x + 0.5)


def attempt_reward(mission, answers, final):
    qs = mission["questions"]
    n = sum(1 for q, a in zip(qs, answers) if a == q["correctAnswerIndex"])
    xp = sum(question_xp(q) for q, a in zip(qs, answers) if a == q["correctAnswerIndex"])
    if final:
        xp = round_half_away(xp * 1.5)
    passed = len(qs) > 0 and n * 10 >= len(qs) * (7 if final else 6)
    perfect = n == len(qs)
    if perfect:
        xp += round_half_away(xp * 0.2)
    coins = n * 5 + (10 if passed else 0) + (15 if perfect else 0)
    return n, xp, coins, passed, perfect


def missions():
    """(key, mission, final) in play order."""
    for level in sorted(ADVENTURE["levels"], key=lambda l: l["id"]):
        for m in level["missions"]:
            yield f"L{level['id']}-M{m['id']}", m, False
        yield f"L{level['id']}-FINAL", level["finalChallenge"], True


def correct_answers(m):
    return [q["correctAnswerIndex"] for q in m["questions"]]


def wrong_answers(m):
    return [(q["correctAnswerIndex"] + 1) % 4 for q in m["questions"]]


# ------------------------------------------------------------------ session helpers
class User:
    def __init__(self, name):
        self.id = str(uuid.uuid4())
        self.name = name
        psql(f"insert into auth.users (id, raw_user_meta_data) values ('{self.id}', '{{\"username\": \"{name}\"}}');")

    def sql(self, body, expect_ok=True):
        return psql("set role authenticated;\n"
                    f"select set_config('request.jwt.claim.sub', '{self.id}', false);\n" + body, expect_ok=expect_ok)

    def value(self, query):
        out = self.sql(query + ";").stdout.strip().splitlines()
        return out[-1] if out else ""

    def json(self, query):
        return json.loads(self.value(query))

    def submit(self, key, answers, attempt=None, played_at=None):
        arr = "{" + ",".join(str(a) for a in answers) + "}"
        extra = f", p_played_at => '{played_at}'" if played_at else ""
        return self.json(f"select public.submit_mission_result(p_attempt_id => '{attempt or uuid.uuid4().hex}', "
                         f"p_adventure_id => '{STARTER}', p_mission_key => '{key}', p_answers => '{arr}'{extra})")

    def fails(self, body, needle):
        r = self.sql(body, expect_ok=False)
        assert r.returncode != 0, f"expected failure containing {needle!r} for: {body}"
        assert needle.lower() in r.stderr.lower(), f"expected {needle!r} in error, got: {r.stderr}"


FAILURES = []


def check(cond, message):
    if cond:
        print("  ok  ", message)
    else:
        print("  FAIL", message)
        FAILURES.append(message)


# ------------------------------------------------------------------ scenarios
def test_pure_functions():
    print("pure functions")
    rows = psql("select public.kv_level_from_xp(0), public.kv_level_from_xp(99), public.kv_level_from_xp(100), "
                "public.kv_level_from_xp(249), public.kv_level_from_xp(250), public.kv_level_from_xp(100000000), "
                "public.kv_cumulative_xp(10);").stdout.strip()
    check(rows == "1|1|2|2|3|100|2700", f"levels and cumulative XP match ProgressionRules ({rows})")
    rows = psql("select public.kv_is_passed(3,4,false), public.kv_is_passed(2,4,false), public.kv_is_passed(4,5,true), "
                "public.kv_is_passed(3,5,true), public.kv_is_passed(0,0,false);").stdout.strip()
    check(rows == "t|f|t|f|f", f"pass thresholds 60%/70% ({rows})")
    rows = psql("select string_agg((public.kv_daily_challenge(d)).challenge_type || ':' || (public.kv_daily_challenge(d)).target, ',') "
                "from (values (date '2020-01-01'), (date '2020-01-02'), (date '2020-01-03'), (date '2026-12-20')) v(d);").stdout.strip()
    # 2026-12-20 is day 2545 since 2020-01-01 -> 2545 % 3 = 1 (correct answers, 12)
    check(rows == "0:2,1:12,2:1,1:12", f"daily challenge rotation matches LearningRules ({rows})")
    rows = psql("select string_agg(public.kv_region_of_level(i, 8, 5)::text, ',') from generate_series(0,7) i;").stdout.strip()
    check(rows == "0,0,1,1,2,3,3,4", f"8 levels spread over 5 regions like RegionOfLevel ({rows})")


def test_seed():
    print("starter adventure seed")
    count = psql(f"select count(*) from public.missions where adventure_id = '{STARTER}';").stdout.strip()
    check(count == "15", f"15 missions stored for the starter adventure ({count})")
    keys = psql(f"select string_agg(mission_key || '@' || level_index, ',' order by level_index, is_final, mission_key) "
                f"from public.missions where adventure_id = '{STARTER}' and level_index < 2;").stdout.strip()
    check(keys == "L1-M1@0,L1-M2@0,L1-FINAL@0,L2-M1@1,L2-M2@1,L2-FINAL@1", f"mission keys match the game ({keys})")


def test_profile_and_grading():
    print("profile creation, grading and rewards")
    a = User("Ada")
    state = a.json("select public.get_my_state()")
    check(state["profile"]["username"] == "Ada" and state["profile"]["total_xp"] == 0, "profile created by the auth trigger")

    plan = list(missions())
    key, m, final = plan[0]
    n, xp, coins, passed, perfect = attempt_reward(m, correct_answers(m), final)
    r = a.submit(key, correct_answers(m), attempt="attempt-1")
    check((r["correct"], r["xp"], r["coins_attempt"], r["passed"], r["perfect"]) == (n, xp, coins, passed, perfect),
          f"{key} graded like the game: {n} correct, {xp} XP, {coins} coins")
    check(r["total_xp"] == xp and r["coins"] == coins, "profile credited")

    dup = a.submit(key, correct_answers(m), attempt="attempt-1")
    check(dup["duplicate"] and dup["total_xp"] == xp, "same attempt id is idempotent")

    worse = a.submit(key, wrong_answers(m))
    check(worse["xp_awarded"] == 0 and worse["coins_awarded"] == 0 and not worse["passed"], "worse replay awards nothing")

    a.fails(f"select public.submit_mission_result('x1', '{STARTER}', 'L1-FINAL', '{{0,0,0,0,0}}');", "locked")
    a.fails(f"select public.submit_mission_result('x2', '{STARTER}', 'L2-M1', '{{0,0,0,0}}');", "locked")
    a.fails(f"select public.submit_mission_result('x3', '{STARTER}', 'L1-M2', '{{0,0}}');", "expected 4 answers")
    a.fails(f"select public.submit_mission_result('x4', '{STARTER}', 'L1-M2', '{{0,0,0,9}}');", "invalid answer")
    a.fails(f"select public.submit_mission_result('x5', '{STARTER}', 'L9-M9', '{{0}}');", "unknown mission")
    check(True, "locked / malformed submissions rejected")

    # Partial improvement pays only the difference.
    key2, m2, _ = plan[1]
    half = correct_answers(m2)[:3] + wrong_answers(m2)[3:]
    r1 = a.submit(key2, half)
    _, xp_half, coins_half, _, _ = attempt_reward(m2, half, False)
    r2 = a.submit(key2, correct_answers(m2))
    _, xp_full, coins_full, _, _ = attempt_reward(m2, correct_answers(m2), False)
    check(r1["xp_awarded"] == xp_half and r2["xp_awarded"] == xp_full - xp_half and r2["coins_awarded"] == coins_full - coins_half,
          f"improvement delta: {xp_half} then +{xp_full - xp_half} XP")

    key3, m3, final3 = plan[2]
    r3 = a.submit(key3, correct_answers(m3))
    _, xp3, _, _, _ = attempt_reward(m3, correct_answers(m3), True)
    check(r3["passed"] and r3["xp"] == xp3, f"final challenge unlocked after both missions, x1.5 XP ({xp3})")
    expected_total = xp + xp_full + xp3
    check(r3["total_xp"] == expected_total, f"total XP {expected_total}")
    level = psql(f"select player_level from public.profiles where id = '{a.id}';").stdout.strip()
    expected_level = psql(f"select public.kv_level_from_xp({expected_total});").stdout.strip()
    check(level == expected_level, f"player level recomputed ({level})")

    # Level 2 is now open.
    key4, m4, _ = plan[3]
    check(a.submit(key4, correct_answers(m4))["passed"], "level 2 opens only after level 1's final")
    return a


def test_rewards_and_achievements(a):
    print("rewards and achievements")
    before = a.json("select public.get_my_state()")["profile"]["coins"]
    r = a.json("select public.claim_reward('chest:chest_village')")
    check(r["claimed"] and r["coins"] == before + 20, "chest gives 20 coins once")
    r = a.json("select public.claim_reward('chest:chest_village')")
    check(not r["claimed"] and r["already_claimed"], "chest cannot be claimed twice")
    a.fails("select public.claim_reward('chest:chest_moon');", "unknown reward")
    a.fails("select public.claim_reward('daily:2020-01-01');", "expired")

    today = psql("select (now() at time zone 'UTC')::date;").stdout.strip()
    # Ada passed 4 missions with 17 correct answers and perfect scores today: every daily challenge type is met.
    r = a.json(f"select public.claim_reward('daily:{today}')")
    check(r["claimed"] and r["xp"] == 30 and r["coins_awarded"] == 50, "daily challenge verified from today's attempts")

    b = User("Ben")
    b.fails(f"select public.claim_reward('daily:{today}');", "not completed")

    for t in ("first_steps", "perfect_score", "challenge_champion"):
        check(a.json(f"select public.unlock_achievement('{t}')")["granted"], f"achievement {t} granted")
    check(a.json("select public.unlock_achievement('first_steps')")["already"], "achievement grant is idempotent")
    a.fails("select public.unlock_achievement('level_10');", "not earned")
    a.fails("select public.unlock_achievement('explorer');", "not earned")
    b.fails("select public.unlock_achievement('first_steps');", "not earned")

    state = a.json("select public.get_my_state()")
    check(len(state["progress"]) == 4 and len(state["achievements"]) == 3 and len(state["claims"]) == 2,
          "get_my_state returns progress, achievements and claims")
    return b


def test_security(a, b):
    print("row level security and privileges")
    check(b.value("select count(*) from public.player_progress") == "0", "users cannot read other players' progress")
    check(b.value("select count(*) from public.profiles") == "1", "users only see their own profile")
    check(b.value(f"select count(*) from public.adventures where id = '{STARTER}'") == "1", "public starter adventure readable")
    a.fails(f"update public.profiles set total_xp = 999999 where id = '{a.id}';", "permission denied")
    a.fails(f"update public.profiles set coins = 999999 where id = '{a.id}';", "permission denied")
    a.sql(f"update public.profiles set username = '  Ada Lovelace the Great Programmer  ', avatar = 'zara' where id = '{a.id}';")
    name = psql(f"select username || '|' || avatar from public.profiles where id = '{a.id}';").stdout.strip()
    check(name == "Ada Lovelace the Great P|zara", f"username trimmed and clipped to 24 ({name})")
    b.sql(f"update public.profiles set username = 'hacked' where id = '{a.id}';")
    check(psql(f"select username from public.profiles where id = '{a.id}';").stdout.strip() != "hacked", "cannot rename other players")
    a.fails("insert into public.player_progress (user_id, adventure_id, mission_id, mission_key, completed) "
            f"select '{a.id}', adventure_id, id, mission_key, true from public.missions limit 1;", "permission denied")
    a.fails("insert into public.achievements (user_id, achievement_type) values (auth.uid(), 'level_10');", "permission denied")
    a.fails("select public.kv_grant(auth.uid(), 100000, 100000);", "permission denied")
    a.fails("select public.kv_store_adventure(auth.uid(), '{\"levels\":[]}'::jsonb, true, null);", "permission denied")
    a.fails("select public.kv_begin_generation(auth.uid(), '{}'::jsonb, 99);", "permission denied")
    a.sql(f"delete from public.adventures where id = '{STARTER}';")
    check(psql(f"select count(*) from public.adventures where id = '{STARTER}';").stdout.strip() == "1", "players cannot delete the public starter")
    r = psql("set role anon;\nselect public.get_my_state();", expect_ok=False)
    check(r.returncode != 0 and "permission denied" in r.stderr, "anon role cannot call game RPCs")


def test_ai_key_vault(a):
    print("AI key in vault")
    psql("insert into vault.decrypted_secrets (name, decrypted_secret) values ('gemini_api_key', 'test-key-123'), ('other_secret', 'nope');")
    a.fails("select public.kv_ai_secret('gemini_api_key');", "permission denied")
    r = psql("set role anon;\nselect public.kv_ai_secret('gemini_api_key');", expect_ok=False)
    check(r.returncode != 0 and "permission denied" in r.stderr, "anon cannot read AI keys")
    got = psql("set role service_role;\nselect coalesce(public.kv_ai_secret('gemini_api_key'), '<null>');").stdout.strip().splitlines()[-1]
    check(got == "test-key-123", f"service role reads the Gemini key ({got})")
    other = psql("set role service_role;\nselect coalesce(public.kv_ai_secret('other_secret'), '<null>');").stdout.strip().splitlines()[-1]
    check(other == "<null>", "only the two AI key names are readable")
    missing = psql("set role service_role;\nselect coalesce(public.kv_ai_secret('anthropic_api_key'), '<null>');").stdout.strip().splitlines()[-1]
    check(missing == "<null>", "an unset key reads as null")


def test_own_adventure_and_rate_limit(b):
    print("generated adventures and rate limit")
    adv = json.loads(json.dumps(ADVENTURE))
    adv["title"] = "Ben's Test Adventure"
    adv["levels"] = adv["levels"][:2]
    adv_json = json.dumps(adv).replace("'", "''")
    adv_id = psql(f"set role service_role;\nselect public.kv_store_adventure('{b.id}', '{adv_json}'::jsonb, false, null);").stdout.strip().splitlines()[-1]
    check(b.value(f"select count(*) from public.missions where adventure_id = '{adv_id}'") == "6", "owner reads own missions")
    other = User("Cy")
    check(other.value(f"select count(*) from public.adventures where id = '{adv_id}'") == "0", "others cannot read private adventures")
    check(b.json("select public.unlock_achievement('creator')")["granted"], "creator achievement verified")
    b.sql(f"delete from public.adventures where id = '{adv_id}';")
    check(psql(f"select count(*) from public.missions where adventure_id = '{adv_id}';").stdout.strip() == "0", "owner deletes own adventure (missions cascade)")

    ok = []
    for _ in range(3):
        r = psql(f"set role service_role;\nselect public.kv_begin_generation('{b.id}', '{{}}'::jsonb, 2);", expect_ok=False)
        ok.append(r.returncode == 0 or "rate_limited" not in r.stderr)
    check(ok == [True, True, False], "daily generation limit enforced")


def test_edge_function_tables():
    """Walk the exact table operations of functions/generate-adventure/store.ts as service_role."""
    print("Edge Function table access (service_role)")
    u = User("Eve")
    svc = "set role service_role;\n"
    def svc_value(sql):
        return psql(svc + sql).stdout.strip().splitlines()[-1]
    gen = svc_value(f"select public.kv_begin_generation('{u.id}', '{{\"subject\":\"x\"}}'::jsonb, 5);")
    check(svc_value(f"select status from public.adventure_generations where id = '{gen}' and user_id = '{u.id}';") == "outlining", "service role reads its generation job")
    psql(svc + f"update public.adventure_generations set outline = '{{}}'::jsonb, status = 'writing' where id = '{gen}';")
    for _ in range(2):  # saveLevel is insert ... on conflict do nothing, and may run twice
        psql(svc + f"insert into public.adventure_generation_levels (generation_id, level_index, level) values ('{gen}', 0, '{{}}'::jsonb) on conflict (generation_id, level_index) do nothing;")
    check(svc_value(f"select count(*) from public.adventure_generation_levels where generation_id = '{gen}';") == "1", "service role saves and lists levels")
    adv = json.loads(json.dumps(ADVENTURE))
    adv["levels"] = adv["levels"][:1]
    adv_json = json.dumps(adv).replace("'", "''")
    adv_id = svc_value(f"select public.kv_store_adventure('{u.id}', '{adv_json}'::jsonb, false, null);")
    check(svc_value(f"select adventure_data->>'title' from public.adventures where id = '{adv_id}';") == adv["title"], "service role reads a stored adventure back")
    psql(svc + f"update public.adventure_generations set status = 'finalized', adventure_id = '{adv_id}' where id = '{gen}';")
    psql(svc + f"update public.adventure_generations set status = 'failed', error = 'x', counts_toward_limit = false where id = '{gen}';")
    check(u.value(f"select status from public.adventure_generations where id = '{gen}'") == "failed", "owner sees the job status")
    r = psql(svc + f"update public.adventure_generations set user_id = gen_random_uuid() where id = '{gen}';", expect_ok=False)
    check(r.returncode != 0 and "permission denied" in r.stderr, "service role cannot reassign a job to another user")
    r = psql(svc + f"delete from public.adventures where id = '{adv_id}';", expect_ok=False)
    check(r.returncode != 0 and "permission denied" in r.stderr, "service role cannot delete adventures directly")


def test_full_adventure():
    print("complete adventure: explorer / adventurer")
    c = User("Dee")
    for key, m, final in missions():
        r = c.submit(key, correct_answers(m))
        if not r["passed"]:
            check(False, f"{key} should pass")
            return
    check(True, "all 15 missions accepted in order")
    for t in ("explorer", "adventurer", "scholar_10", "level_5"):
        check(c.json(f"select public.unlock_achievement('{t}')")["granted"], f"achievement {t} verified")
    total = sum(attempt_reward(m, correct_answers(m), f)[1] for _, m, f in missions())
    xp = c.json("select public.get_my_state()")["profile"]["total_xp"]
    check(xp == total, f"perfect run XP {xp} == reference {total}")


def test_played_at_clamp():
    print("offline play timestamps")
    d = User("Eve")
    key, m, _ = next(missions())
    d.submit(key, correct_answers(m), played_at="2001-01-01T00:00:00Z")
    age = psql(f"select extract(day from now() - played_at)::int from public.mission_attempts where user_id = '{d.id}';").stdout.strip()
    check(age == "7", f"played_at older than 7 days clamped ({age} days)")


def test_typed_answers():
    """Learning modes: typed answers (code completion) are graded on the server with the game's rules."""
    print("typed answers (programming adventure)")
    adv = json.load(open(os.path.join(HERE, "fixtures", "programming_adventure.json"), encoding="utf-8"))
    u = User("Tia")
    adv_json = json.dumps(adv).replace("'", "''")
    adv_id = psql(f"set role service_role;\nselect public.kv_store_adventure('{u.id}', '{adv_json}'::jsonb, false, null);").stdout.strip().splitlines()[-1]
    m1 = adv["levels"][0]["missions"][0]["questions"]

    def submit(key, answers, texts):
        arr = "{" + ",".join(str(a) for a in answers) + "}"
        t = json.dumps(texts).replace("'", "''")
        return u.json(f"select public.submit_mission_result(p_attempt_id => '{uuid.uuid4().hex}', p_adventure_id => '{adv_id}', "
                      f"p_mission_key => '{key}', p_answers => '{arr}', p_text_answers => '{t}'::jsonb)")

    wrong = submit("L1-M1", [(m1[0]["correctAnswerIndex"] + 1) % 4, 0, 0], [None, ["Range"], ["def", "nme"]])
    check(wrong["correct"] == 0 and not wrong["passed"], "wrong typed answers score 0 (case-sensitive code)")
    right = submit("L1-M1", [m1[0]["correctAnswerIndex"], 0, 0], [None, [" range "], ["def", "name"]])
    check(right["correct"] == 3 and right["perfect"], "correct typed answers score 3/3 (spaces ignored)")
    check(u.value(f"select text_answers::text from public.mission_attempts where user_id = '{u.id}' and correct = 3") == '[null, [" range "], ["def", "name"]]',
          "typed answers are stored with the attempt")
    u.fails(f"select public.submit_mission_result('t1', '{adv_id}', 'L1-FINAL', '{{0,0,0}}', null, '[null]'::jsonb);", "expected 3 text answers")
    u.fails(f"select public.submit_mission_result('t2', '{adv_id}', 'L1-FINAL', '{{0,1,0}}', null, '[null,null,null]'::jsonb);", "invalid answer")
    no_text = u.json(f"select public.submit_mission_result('t3', '{adv_id}', 'L1-FINAL', '{{0,0,0}}')")
    check(no_text["correct"] <= 1, "typed questions without text answers are not counted (old clients)")


def run_all(strict):
    print("setting up", DB, "with the live project's strict default rights" if strict else "with the default rights of older projects")
    setup(strict)
    test_pure_functions()
    test_seed()
    a = test_profile_and_grading()
    b = test_rewards_and_achievements(a)
    test_security(a, b)
    test_ai_key_vault(a)
    test_own_adventure_and_rate_limit(b)
    test_edge_function_tables()
    test_full_adventure()
    test_played_at_clamp()
    test_typed_answers()
    expansion_tests.run(sys.modules[__name__])


def main():
    keep = "--keep" in sys.argv
    for strict in (False, True):
        run_all(strict)
    if not keep:
        psql(f"drop database {DB};", db="postgres")
    print()
    if FAILURES:
        print(f"{len(FAILURES)} FAILED:")
        for f in FAILURES:
            print("  -", f)
        return 1
    print("all SQL tests passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
