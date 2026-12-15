#!/usr/bin/env bash
# event-updates-handover-race.sh: two people at the same moment, for
#   supabase/migrations/20261215100000_event_updates_and_handover.sql
# One psql session holds its transaction open for two seconds; a second one
# runs into it. Each case says who must win, checks that the second session
# really waited on a lock where it should (so the case proves the lock and not
# the timing), and checks that the club still has exactly one owner.
#
#   bash scripts/sql/event-updates-handover-race.sh
#
# LOCAL ONLY: it talks to the supabase_db_vibe container through docker exec
# (the unix socket) and has no way to take another address. Unlike
# event-updates-handover-check.sql it has to commit, so it makes its own
# accounts and clubs (names starting "EUHR ", addresses at example.test) and
# removes them at the end, whatever happened; a run that was killed is cleaned
# by the next one.
# Expected last line: event-updates-handover-race: all N cases passed.
#
#   R1  the 3rd and the 4th update at once: one sent, one refused; a Club log
#       line for each one sent.
#   R2  the same update twice at once (a retry): sent, already, one notice each,
#       one Club log line.
#   R3  eight officers' taps at once on a new event: exactly three sent, three
#       Club log lines.
#   R4  the event is hidden while a send waits: not_found.
#   R5  two accepts at once: accepted, already, one Club log line; the
#       officer's offer notice is gone.
#   R6  Call it off first, then the accept: gone; the offer notice is gone.
#   R7  the accept first, then Call it off: nothing left to call off; the
#       offer notice is gone.
#   R8  the officer is made a member, then the accept: gone.
#   R9  the officer leaves, then the accept: gone.
#   R10 the accept first, then the owner removes that officer (a guarded
#       delete, as the route writes it): nothing is removed.
#   R11 the club is hidden, then the accept: hidden.
#   R12 the club is deleted, then the accept: not_found.
#   R13 the accept first, then the old owner asks another officer: refused, and
#       the club's one place is free for the new owner.
#   R14 the officer is made a member, then the owner asks them: refused.
#   R15 the club is hidden, then the owner asks: refused.
set -euo pipefail

C=supabase_db_vibe
OUT=$(mktemp -d)
PASSED=0
FAILED=0
DONE=0

q()  { docker exec -i "$C" psql -U postgres -d postgres -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
# One session under its own name, so the other can see what it is doing.
as() { docker exec -i -e PGAPPNAME="$1" "$C" psql -U postgres -d postgres -XAtq; }

clean() {
  q "delete from public.orgs where name like 'EUHR %';
     delete from auth.users where email like 'euhr-%@example.test';" >/dev/null
}
finish() {
  local code=$?
  [ "$DONE" = 1 ] || echo "event-updates-handover-race: STOPPED before the end (exit $code)"
  clean || true; rm -rf "$OUT"
}
trap finish EXIT

ok() { # case, got, wanted
  if [ "$2" = "$3" ]; then PASSED=$((PASSED + 1)); echo "ok: $1 ($2)"
  else FAILED=$((FAILED + 1)); echo "FAILED: $1 (got \"$2\", expected \"$3\")"; fi
}
until_true() { # a query that answers t
  for _ in $(seq 1 60); do [ "$(q "$1")" = t ] && return 0; sleep 0.05; done
  return 1
}
# race FIRST SECOND: FIRST runs and keeps its transaction open; SECOND starts
# while it does. Sets A, B (their answers) and W (did SECOND wait on a lock).
race() {
  printf 'begin;\nset local role service_role;\n%s\nselect from pg_sleep(2);\ncommit;\n' "$1" | as euhr_a >"$OUT/a" 2>&1 &
  until_true "select exists (select 1 from pg_stat_activity where application_name = 'euhr_a' and wait_event = 'PgSleep')" || { echo "the first session never ran:"; cat "$OUT/a"; }
  printf 'set role service_role;\n%s\n' "$2" | as euhr_b >"$OUT/b" 2>&1 &
  if until_true "select exists (select 1 from pg_stat_activity where application_name = 'euhr_b' and wait_event_type = 'Lock')"; then W=waited; else W="did not wait"; fi
  wait
  A=$(sed '/^$/d' "$OUT/a" | paste -sd' ' -); B=$(sed '/^$/d' "$OUT/b" | paste -sd' ' -)
}
id()   { q "select id from public.users where name = 'EUHR $1'"; }
send() { echo "select public.event_update_send('$1', '$2', '$3', 'The door is on the 11th Street side.') ->> 'word';"; }
uuid() { q "select gen_random_uuid()"; }
event() { # a new event of the club, with out1 and out2 Going; prints its id
  q "with e as (insert into public.events (org_id, creator_id, title, starts_at, ends_at)
                values ('$CLUB', '$OWNER', 'EUHR event', now() + interval '1 day', now() + interval '1 day 2 hours') returning id),
          r as (insert into public.rsvps (event_id, user_id, status) select e.id, u.id, 'going' from e, public.users u where u.name in ('EUHR out1', 'EUHR out2'))
     select id from e"
}
club() { # a new club: owner, two officers; prints its id
  q "with o as (insert into public.orgs (handle, name, owner_id, verified)
                values ('euhr_' || left(md5(random()::text), 12), 'EUHR club', '$OWNER', true) returning id),
          m as (insert into public.org_members (org_id, user_id, role)
                select o.id, v.u, v.r from o, (values ('$OWNER'::uuid, 'owner'), ('$OFF1'::uuid, 'admin'), ('$OFF2'::uuid, 'admin')) v (u, r))
     select id from o"
}
offer() { q "insert into public.org_handovers (org_id, from_user, to_user) values ('$1', '$OWNER', '$OFF1') returning id"; }
# The officer's Otto row for the offer, as sendHandoverNotice writes it; and how many are left.
note()  { q "insert into public.notifications (user_id, actor_id, type, org_id) values ('$OFF1', '$OWNER', 'club_handover_offer', '$1')"; }
notes() { q "select count(*) from public.notifications where user_id = '$OFF1' and org_id = '$1' and type = 'club_handover_offer'"; }
lines() { q "select count(*) from public.club_log where subject_id = '$1' and kind = 'event_update_sent'"; }
accept() { echo "select public.org_handover_accept('$OFF1', '$1', '$2');"; }
owner() { # the one owner's name, or what is wrong
  q "select case when count(*) = 1 and bool_and(m.user_id = o.owner_id) then min(u.name) else count(*) || ' owner rows, or not owner_id' end
       from public.orgs o join public.org_members m on m.org_id = o.id and m.role = 'owner' join public.users u on u.id = m.user_id where o.id = '$1'"
}

clean
for k in owner off1 off2 out1 out2; do
  q "insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
     values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'euhr-$k@example.test',
             jsonb_build_object('full_name', 'EUHR $k', 'terms_version', '2026-01-01', 'age_attested', true), now(), now());
     update public.users u set name = 'EUHR $k', school_verified = true from auth.users a where a.id = u.id and a.email = 'euhr-$k@example.test';"
done
OWNER=$(id owner); OFF1=$(id off1); OFF2=$(id off2)
CLUB=$(club)

# --- Updates ----------------------------------------------------------------------
E=$(event)
q "$(send "$OWNER" "$E" "$(uuid)") $(send "$OWNER" "$E" "$(uuid)")" >/dev/null
race "$(send "$OFF1" "$E" "$(uuid)")" "$(send "$OFF2" "$E" "$(uuid)")"
ok "R1 the 3rd and the 4th at once" "$A / $B / $W" "sent / limit / waited"
ok "R1 three updates, two notices each, three Club log lines" "$(q "select (select count(*) from public.event_updates where event_id = '$E') || '/' || (select count(*) from public.notifications where event_id = '$E')")/$(lines "$E")" "3/6/3"

E=$(event); ID=$(uuid)
race "$(send "$OFF1" "$E" "$ID")" "$(send "$OFF1" "$E" "$ID")"
ok "R2 the same one twice at once" "$A / $B / $W" "sent / already / waited"
ok "R2 one update, two notices, one Club log line" "$(q "select (select count(*) from public.event_updates where event_id = '$E') || '/' || (select count(*) from public.notifications where event_id = '$E')")/$(lines "$E")" "1/2/1"

E=$(event)
for i in 1 2 3 4 5 6 7 8; do
  if [ $((i % 2)) = 0 ]; then who=$OFF1; else who=$OFF2; fi
  printf 'set role service_role;\n%s\n' "$(send "$who" "$E" "$(uuid)")" >"$OUT/in$i"
done
for i in 1 2 3 4 5 6 7 8; do as "euhr_$i" <"$OUT/in$i" >"$OUT/out$i" 2>&1 & done
wait
ok "R3 eight at once" "$(cat "$OUT"/out? | sort | uniq -c | awk '{print $1, $2}' | paste -sd, -)" "5 limit,3 sent"
ok "R3 three updates, six notices, three Club log lines" "$(q "select (select count(*) from public.event_updates where event_id = '$E') || '/' || (select count(*) from public.notifications where event_id = '$E')")/$(lines "$E")" "3/6/3"

E=$(event)
race "update public.events set deleted_at = now() where id = '$E';" "$(send "$OFF1" "$E" "$(uuid)")"
ok "R4 hidden while a send waits" "$B / $W" "not_found / waited"

# --- The hand-over -----------------------------------------------------------------
O=$(club); H=$(offer "$O"); note "$O" >/dev/null
race "$(accept "$O" "$H")" "$(accept "$O" "$H")"
ok "R5 two accepts at once" "$A / $B / $W / $(owner "$O")" "accepted / already / waited / EUHR off1"
ok "R5 one Club log line, no offer notice" "$(q "select count(*) from public.club_log where org_id = '$O' and kind = 'owner_changed'")/$(notes "$O")" "1/0"

O=$(club); H=$(offer "$O"); note "$O" >/dev/null
race "delete from public.org_handovers where org_id = '$O' and id = '$H';" "$(accept "$O" "$H")"
ok "R6 called off first" "$B / $W / $(owner "$O") / $(notes "$O")" "gone / waited / EUHR owner / 0"

O=$(club); H=$(offer "$O"); note "$O" >/dev/null
race "$(accept "$O" "$H")" "with d as (delete from public.org_handovers where org_id = '$O' and id = '$H' returning 1) select count(*) from d;"
ok "R7 accepted first, then called off" "$A / $B / $W / $(owner "$O") / $(notes "$O")" "accepted / 0 / waited / EUHR off1 / 0"

O=$(club); H=$(offer "$O")
race "update public.org_members set role = 'member' where org_id = '$O' and user_id = '$OFF1' and role = 'admin';" "$(accept "$O" "$H")"
ok "R8 made a member first" "$B / $W / $(owner "$O")" "gone / waited / EUHR owner"

O=$(club); H=$(offer "$O")
race "delete from public.org_members where org_id = '$O' and user_id = '$OFF1' and role <> 'owner';" "$(accept "$O" "$H")"
ok "R9 the officer left first" "$B / $W / $(owner "$O")" "gone / waited / EUHR owner"

O=$(club); H=$(offer "$O")
race "$(accept "$O" "$H")" "with d as (delete from public.org_members where org_id = '$O' and user_id = '$OFF1' and role <> 'owner' returning 1) select count(*) from d;"
ok "R10 accepted first, then removed as an officer" "$A / $B / $W / $(owner "$O")" "accepted / 0 / waited / EUHR off1"

O=$(club); H=$(offer "$O")
race "update public.orgs set hidden_at = now() where id = '$O';" "$(accept "$O" "$H")"
ok "R11 hidden first" "$B / $W / $(owner "$O")" "hidden / waited / EUHR owner"

O=$(club); H=$(offer "$O")
race "delete from public.orgs where id = '$O';" "$(accept "$O" "$H")"
ok "R12 deleted first" "$B / $W" "not_found / waited"

ask() { echo "insert into public.org_handovers (org_id, from_user, to_user) values ('$1', '$2', '$3');"; }
why() { echo "$1" | sed -n 's/^ERROR: *\(org_handovers: [a-z_]*\).*/\1/p'; }
O=$(club); H=$(offer "$O")
race "$(accept "$O" "$H")" "$(ask "$O" "$OWNER" "$OFF2")"
ok "R13 accepted first, then the old owner asks" "$A / $(why "$B") / $W / $(owner "$O")" "accepted / org_handovers: owner_only / waited / EUHR off1"
ok "R13 the new owner can ask" "$(q "$(ask "$O" "$OFF1" "$OFF2") select count(*) from public.org_handovers where org_id = '$O' and from_user = '$OFF1'")" "1"

O=$(club)
race "update public.org_members set role = 'member' where org_id = '$O' and user_id = '$OFF1' and role = 'admin';" "$(ask "$O" "$OWNER" "$OFF1")"
ok "R14 made a member first, then asked" "$(why "$B") / $W / $(q "select count(*) from public.org_handovers where org_id = '$O'")" "org_handovers: not_officer / waited / 0"

O=$(club)
race "update public.orgs set hidden_at = now() where id = '$O';" "$(ask "$O" "$OWNER" "$OFF1")"
ok "R15 hidden first, then asked" "$(why "$B") / $W / $(q "select count(*) from public.org_handovers where org_id = '$O'")" "org_handovers: club_hidden / waited / 0"

clean
ok "nothing left behind" "$(q "select (select count(*) from public.users where name like 'EUHR %') + (select count(*) from public.orgs where name like 'EUHR %') + (select count(*) from public.events where title like 'EUHR %')")" "0"

DONE=1
if [ "$FAILED" -gt 0 ]; then echo "event-updates-handover-race: $FAILED of $((PASSED + FAILED)) cases FAILED"; exit 1; fi
echo "event-updates-handover-race: all $PASSED cases passed"
