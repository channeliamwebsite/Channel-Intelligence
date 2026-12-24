#!/usr/bin/env bash
# Practises docs/BACKUP_RESTORATION_PRIVACY_PROCEDURE.md on a LOCAL throwaway server with made-up people:
# back up, erase two people, restore the old backup, run private.after_restore(), check nobody came back.
#
#   supabase/scripts/restore-drill.sh        (needs PostgreSQL 17 tools; plain PostgreSQL, uses the shim)
#
# Environment: PGPORT (default 55432), PGBIN (folder of psql and pg_dump, default: PATH).
# Only ever connects to 127.0.0.1, and only to databases it creates: channeliam_test_drill_a and _b.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${PGBIN:+$PGBIN/}"; PORT="${PGPORT:-55432}"; export PGCLIENTENCODING=UTF8
TMP="$(mktemp -d)"; trap 'rm -rf "${TMP:?}"' EXIT
db() { "${BIN}psql" -h 127.0.0.1 -p "$PORT" -U postgres -d "$1" -X -q -At -v ON_ERROR_STOP=1 "${@:2}"; }
A=channeliam_test_drill_a; B=channeliam_test_drill_b
for d in $A $B; do db postgres -c "set client_min_messages = error" -c "drop database if exists $d with (force)" -c "create database $d"; done

{ cat "$HERE/tests/support/supabase_shim.sql"; for f in "$HERE"/migrations/*.sql; do echo "begin;"; cat "$f"; echo; echo "commit;"; done; } | db $A >/dev/null 2>"$TMP/setup.log" || { cat "$TMP/setup.log"; exit 1; }
W=10000000-0000-0000-0000-000000000001; O=00000000-0000-0000-0000-00000000000a
db $A >/dev/null <<SQL
insert into auth.users (id, email, email_confirmed_at) values ('$O', 'owner@example.com', now());
insert into public.workspaces (id, name, slug) values ('$W', 'Drill', 'drill');
insert into public.workspace_members (workspace_id, user_id, role) values ('$W', '$O', 'owner');
insert into public.content_sources (id, workspace_id, platform, source_type, external_content_id, title, url, account_name)
  values ('50000000-0000-0000-0000-000000000001', '$W', 'YouTube', 'YouTube Video', 'drillvideo1', 'V', 'https://www.youtube.com/watch?v=drillvideo1', 'C');
insert into public.person_profiles (id, workspace_id, full_name) values ('60000000-0000-0000-0000-000000000001', '$W', 'Drill Asha');
insert into public.social_identities (id, workspace_id, platform, platform_user_id, username, display_name, created_at)
  select ('70000000-0000-0000-0000-00000000000' || n)::uuid, '$W', 'YouTube', 'UCdrill' || n, 'drill' || n, 'Drill', now() - interval '40 days' from generate_series(1, 3) n;
insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, comment_text, published_at, last_seen_at)
  select '$W', '50000000-0000-0000-0000-000000000001', id, 'comment', 'c' || username, 'text by ' || username, now(), now() - case when username = 'drill3' then interval '40 days' else interval '0' end from public.social_identities;
insert into public.ingestion_runs (workspace_id, kind, status) values ('$W', 'youtube_sync', 'queued');
SQL

"${BIN}pg_dump" -h 127.0.0.1 -p "$PORT" -U postgres -d $A -Fc -f "$TMP/before.dump"

{ cat <<SQL
begin;
do \$\$ begin perform set_config('request.jwt.claims', '{"sub":"$O","role":"authenticated","aal":"aal2"}', true); end \$\$;
set local role authenticated;
do \$\$ begin
  perform public.erase_person('60000000-0000-0000-0000-000000000001');
  perform public.erase_identity('70000000-0000-0000-0000-000000000002');
end \$\$;
select public.get_erasure_list('$W');
commit;
SQL
} | db $A > "$TMP/list.json"

"${BIN}pg_restore" -h 127.0.0.1 -p "$PORT" -U postgres -d $B --exit-on-error "$TMP/before.dump"
Q="select (select count(*) from public.person_profiles) || ' profile, commenters ' || coalesce((select string_agg(username, ',' order by username) from public.social_identities), 'none') || ', ' || (select count(*) from public.comments) || ' comments, ' || (select count(*) from public.ingestion_runs where status in ('queued', 'running')) || ' waiting job'"
BEFORE="$(db $B -c "$Q")"; echo "restored:      $BEFORE"
{ printf "select private.after_restore(\$list\$"; cat "$TMP/list.json"; printf "\$list\$::jsonb);\n"; } | db $B
AFTER="$(db $B -c "$Q")"; echo "after cleanup: $AFTER"
for d in $A $B; do db postgres -c "drop database $d with (force)"; done
[ "$BEFORE" = "1 profile, commenters drill1,drill2,drill3, 3 comments, 1 waiting job" ] && [ "$AFTER" = "0 profile, commenters drill1, 1 comments, 0 waiting job" ] \
  && echo "drill passed" || { echo "DRILL FAILED"; exit 1; }
