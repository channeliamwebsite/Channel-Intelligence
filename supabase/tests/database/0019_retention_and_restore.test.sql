-- 0019: retention of other records, and erasures after a restore. All data here is test data and is rolled back.

-- ============================================================ fixtures: two workspaces
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'owner.a@example.com',   now()),
  ('00000000-0000-0000-0000-00000000000e', 'analyst.n@example.com', now()),
  ('00000000-0000-0000-0000-00000000000f', 'owner.b@example.com',   now());
reset role;
insert into public.workspaces (id, name, slug) values
  ('10000000-0000-0000-0000-000000000001', 'One', 'one'), ('10000000-0000-0000-0000-000000000002', 'Two', 'two');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'analyst'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000f', 'owner');
create temp table t (k text primary key, v jsonb) on commit drop;
grant all on t to public;
create function tests.w(n int) returns uuid language sql immutable as $$ select ('10000000-0000-0000-0000-00000000000' || n)::uuid $$;
grant execute on all functions in schema tests to public;

-- ============================================================ 1. old records
insert into public.notifications (workspace_id, recipient_id, category, title, description, link_path, created_at)
  select tests.w(1), '00000000-0000-0000-0000-00000000000a', (enum_range(null::public.notification_category))[1], 'n' || d, 'x', '/', now() - d * interval '1 day' from unnest(array[1, 89, 91, 400]) d;
insert into public.ingestion_runs (workspace_id, kind, status, created_at, finished_at)
  select tests.w(1), 'youtube_sync', 'succeeded', now() - d * interval '1 day', now() - d * interval '1 day' from unnest(array[1, 89, 91]) d;
insert into audit.audit_log (workspace_id, actor_kind, table_name, action, occurred_at) values
  (tests.w(1), 'system', 'old', 'x', now() - interval '731 days'), (tests.w(1), 'system', 'old', 'y', now() - interval '729 days'),
  (null, 'system', 'old', 'z', now() - interval '731 days'), (tests.w(2), 'system', 'old', 'x', now() - interval '731 days');
insert into public.content_sources (id, workspace_id, platform, source_type, external_content_id, title, url, account_name, ingestion_error, ingestion_checked_at) values
  ('50000000-0000-0000-0000-000000000001', tests.w(1), 'YouTube', 'YouTube Video', 'video000001', 'V', 'https://www.youtube.com/watch?v=video000001', 'C', 'video000001 is private', now() - interval '29 days'),
  ('50000000-0000-0000-0000-000000000002', tests.w(1), 'YouTube', 'YouTube Video', 'video000002', 'V', 'https://www.youtube.com/watch?v=video000002', 'C', 'video000002 is private', now() - interval '27 days');
update public.integrations set last_error = 'video000001 failed', last_tested_at = now() - interval '29 days' where provider = 'youtube';
create temp table before_log on commit drop as select max(id) as id from audit.audit_log;
insert into t select 'purge', private.purge_old_records();
select tests.ok((select v -> tests.w(1)::text = '{"notifications":2,"jobs":1,"log_entries":1,"messages":1}' from t where k = 'purge'), 'counts of what was removed');
select tests.ok((select v -> tests.w(2)::text ->> 'log_entries' = '1' from t where k = 'purge'), 'every workspace is cleaned');
select tests.rows($$select count(*) from public.notifications$$, 2, 'notifications of 90 days stay');
select tests.rows($$select count(*) from public.ingestion_runs$$, 2, 'so do finished jobs');
select tests.ok((select array_agg(action order by action) = '{y}' from audit.audit_log where table_name = 'old'), 'log entries go after 24 months, not before');
select tests.ok((select ingestion_error is null from public.content_sources where external_content_id = 'video000001')
  and (select ingestion_error is not null from public.content_sources where external_content_id = 'video000002'), 'old messages about a video are cleared');
select tests.ok((select last_error is not null from public.integrations where workspace_id = tests.w(1) and provider = 'youtube')
  and (select last_error is null from public.integrations where workspace_id = tests.w(2) and provider = 'youtube'), 'a connection message goes when no sync ran for 28 days');
select tests.ok((select count(*) = 2 and bool_and(action = 'retention_cleanup') from audit.audit_log where id > (select id from before_log)), 'one log entry per workspace, no copies of what was deleted');
select tests.ok(private.purge_old_records() = '{}', 'nothing left to do');
insert into public.ingestion_runs (id, workspace_id, kind, status, created_at) values ('90000000-0000-0000-0000-000000000001', tests.w(1), 'youtube_sync', 'queued', now() - interval '200 days');
select tests.ok(private.purge_old_records() = '{}', 'an unfinished job is not removed');
update public.workspace_retention_policies set retention_days = 30 where workspace_id = tests.w(1) and category = 'notifications';
insert into public.notifications (workspace_id, recipient_id, category, title, description, link_path, created_at)
  select w, u, (enum_range(null::public.notification_category))[1], 'n', 'x', '/', now() - interval '40 days'
  from (values (tests.w(1), '00000000-0000-0000-0000-00000000000a'::uuid), (tests.w(2), '00000000-0000-0000-0000-00000000000f')) v(w, u);
select tests.ok(private.purge_old_records() #>> array[tests.w(1)::text, 'notifications'] = '2' and (select count(*) = 1 from public.notifications where workspace_id = tests.w(2)), 'the period of each workspace counts');
select tests.throws($$update public.workspace_retention_policies set retention_days = 100 where category = 'audit_log'$$, '23514', 'the change log cannot be set below 24 months');
select tests.ok((select count(*) filter (where jobname in ('nightly-cleanup', 'youtube-data-expiry')) = 2 and count(*) filter (where jobname = 'nightly-cleanup' and command = 'select private.nightly_cleanup()' and schedule = '45 20 * * *') = 1 from cron.job), 'one more job, once a day');

-- ============================================================ 2. export log
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select public.log_export(tests.w(1), 'comments', 3, '{"search":"Asha Rao video000001","platform":"YouTube","Asha Rao":1}');
select public.log_export(tests.w(1), 'comments', 0, '["Asha"]');
select tests.as_postgres();
select tests.ok((select array_agg(new_data order by id) = array['{"row_count":3,"filters":["platform","search"]}', '{"row_count":0,"filters":[]}']::jsonb[] from audit.audit_log where action = 'export'), 'the export log keeps the names of the filters only');

-- ============================================================ 3. people: Asha (profile), Ben (no profile), Cara (stays)
create function tests.people() returns void language sql as $$
  -- as a restore does it: rows arrive without triggers
  select set_config('session_replication_role', 'replica', true);
  delete from public.comments; delete from public.social_identities;
  insert into public.person_profiles (id, workspace_id, full_name) values ('60000000-0000-0000-0000-000000000001', tests.w(1), 'Asha Rao');
  insert into public.social_identities (id, workspace_id, platform, platform_user_id, username, display_name) values
    ('70000000-0000-0000-0000-000000000001', tests.w(1), 'YouTube', 'UCasha', 'asha', 'Asha'),
    ('70000000-0000-0000-0000-000000000002', tests.w(1), 'YouTube', 'hashed:' || private.identity_hash(tests.w(1), 'YouTube', 'UCben'), 'ben', 'YouTube commenter'),
    ('70000000-0000-0000-0000-000000000003', tests.w(1), 'YouTube', 'UCcara', 'cara', 'Cara');
  update public.social_identities set person_profile_id = '60000000-0000-0000-0000-000000000001', match_status = (enum_range(null::public.identity_match_status))[1] where platform_user_id = 'UCasha';
  insert into public.comments (id, workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, parent_comment_id, comment_text, published_at, last_seen_at) values
    ('80000000-0000-0000-0000-000000000001', tests.w(1), '50000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'comment', 'ca', null, 'by asha', now(), now()),
    ('80000000-0000-0000-0000-000000000002', tests.w(1), '50000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 'comment', 'cb', null, 'by ben', now(), now()),
    ('80000000-0000-0000-0000-000000000003', tests.w(1), '50000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000003', 'reply', 'cb.1', '80000000-0000-0000-0000-000000000002', 'cara to ben', now(), now()),
    ('80000000-0000-0000-0000-000000000004', tests.w(1), '50000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000003', 'comment', 'cc', null, 'by cara', now(), now());
  select set_config('session_replication_role', 'origin', true);
$$;
create function tests.left_over() returns text language sql as $$
  select (select count(*) from public.person_profiles) || '/' || (select string_agg(username, ',' order by username) from public.social_identities) || '/' || (select string_agg(external_comment_id, ',' order by external_comment_id) from public.comments) $$;
select tests.people();
select tests.ok(tests.left_over() = '1/asha,ben,cara/ca,cb,cb.1,cc', 'three people, four comments');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.erase_person('60000000-0000-0000-0000-000000000001')$$, '42501', 'an analyst still cannot erase a profile');
select tests.throws($$select public.erase_identity('70000000-0000-0000-0000-000000000002')$$, '42501', 'or a commenter');
select tests.throws($$select public.get_erasure_list(tests.w(1))$$, '42501', 'or read the erasure list');
select tests.throws($$select private.erase_identity_data('70000000-0000-0000-0000-000000000002')$$, '42501', 'the unchecked functions are internal');
select tests.throws($$select private.after_restore('{}')$$, '42501', 'so is the restore step');
select tests.as_user('00000000-0000-0000-0000-00000000000f', 'aal2');
select tests.throws($$select public.get_erasure_list(tests.w(1))$$, '42501', 'another workspace''s owner cannot read the list');
select tests.throws($$select public.erase_identity('70000000-0000-0000-0000-000000000002')$$, null, 'or erase here');
select tests.as_user('00000000-0000-0000-0000-00000000000a');
select tests.throws($$select public.get_erasure_list(tests.w(1))$$, '42501', 'the owner needs two-step verification');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.throws($$select public.erase_identity('70000000-0000-0000-0000-000000000001')$$, '55000', 'a linked commenter is erased through the profile');
select tests.ok(public.erase_person('60000000-0000-0000-0000-000000000001') = '{"identities":1,"comments":1,"evidence":0,"leads":0}', 'the owner erases Asha');
select tests.ok(public.erase_identity('70000000-0000-0000-0000-000000000002') = '{"identities":1,"comments":1,"replies":1}', 'and Ben, with the reply to Ben');
insert into t select 'list', public.get_erasure_list(tests.w(1));
select tests.as_service();
select tests.throws($$select public.get_erasure_list(tests.w(1))$$, '42501', 'not for the import function');
select tests.as_postgres();
select tests.ok(tests.left_over() = '0/cara/cc', 'only Cara is left');
select tests.ok((select bool_and(actor_id is not null and actor_kind = 'user') and count(*) = 2 from audit.audit_log where action = 'erase_person' and new_data is not null), 'the log says who erased');
select tests.ok((select jsonb_array_length(v -> 'accounts') = 2 and v -> 'profiles' = '["60000000-0000-0000-0000-000000000001"]' from t where k = 'list'), 'the list has both');
select tests.ok((select v::text !~* 'asha|ben|cara|UC' from t where k = 'list'), 'and no name, channel ID or text');

-- ============================================================ 4. the database is restored from a backup made before the erasure
create function tests.restore() returns void language sql as $$
  delete from private.erased_identities; delete from audit.audit_log where action = 'erase_person'; delete from public.comments; delete from public.social_identities;
  select tests.people(); $$;
select tests.restore();
select tests.ok(tests.left_over() = '1/asha,ben,cara/ca,cb,cb.1,cc', 'the erased people are back');
select tests.throws($$select private.after_restore(null)$$, '22023', 'no list, no cleanup');
select tests.throws($$select private.after_restore('{"format":"x"}')$$, '22023', 'something else is refused');
select tests.throws($$select private.after_restore((select v || '{"workspace_id":"10000000-0000-0000-0000-000000000009"}' from t where k = 'list'))$$, '22023', 'a list of another workspace is refused');
select tests.throws($$select private.after_restore((select v || '{"accounts":[{"platform":"YouTube","code":"short"}]}' from t where k = 'list'))$$, '23514', 'a damaged code is refused');
select tests.ok(tests.left_over() = '1/asha,ben,cara/ca,cb,cb.1,cc' and (select status = 'queued' from public.ingestion_runs where id = '90000000-0000-0000-0000-000000000001'), 'a refused call changes nothing');
update public.comments set last_seen_at = now() - interval '29 days', created_at = now() - interval '29 days' where external_comment_id = 'cc';
insert into t select 'done', private.after_restore((select v from t where k = 'list'));
select tests.ok((select (v - 'list_exported_at' - 'expired_youtube_data' - 'old_records') = '{"codes_added":2,"people_erased_again":2,"jobs_stopped":1}' from t where k = 'done'), 'it reports what it did');
select tests.rows($$select count(*) from public.comments$$, 0, 'erased people, the reply to Ben and the expired comment are gone');
select tests.rows($$select count(*) from public.social_identities where username in ('asha', 'ben')$$, 0, 'and their accounts');
select tests.rows($$select count(*) from public.person_profiles$$, 0, 'and the profile');
select tests.ok((select status = 'failed' and outcome_code = 'cancelled' and lease_token is null from public.ingestion_runs where id = '90000000-0000-0000-0000-000000000001'), 'a restored job does not go on');
select tests.ok((select count(*) = 1 from audit.audit_log where action = 'after_restore'), 'the step is logged');
select tests.ok(not exists (select 1 from audit.audit_log a where a.action in ('after_restore', 'erase_person') and a::text ~* 'asha|by ben|UC'), 'without personal data');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.ok((select public.get_erasure_list(tests.w(1)) - 'exported_at' = v - 'exported_at' from t where k = 'list'), 'the next list is as complete as this one');
select tests.as_postgres();
select tests.ok((private.after_restore((select v from t where k = 'list')) ->> 'people_erased_again')::int = 0, 'running it twice is harmless');

-- ============================================================ 5. the nightly job catches what the database itself knows
select tests.people();
select tests.ok((private.nightly_cleanup() ->> 'erased_again')::int = 2, 'erased people who came back are found at night');
select tests.ok(not exists (select 1 from public.social_identities where username in ('asha', 'ben')) and not exists (select 1 from public.person_profiles), 'and deleted');
select tests.ok(private.nightly_cleanup() = '{"erased_again":0,"old_records":{}}', 'once');

select * from tests.finish();
