-- 0016/0017: expired YouTube data is deleted, erased people stay erased, the comment
-- view is fast. All data here is test data and is rolled back.

-- ============================================================ fixtures
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'owner.a@example.com',   now()),
  ('00000000-0000-0000-0000-00000000000e', 'analyst.n@example.com', now()),
  ('00000000-0000-0000-0000-00000000000b', 'owner.b@example.com',   now());
reset role;
insert into public.workspaces (id, name, slug) values
  ('10000000-0000-0000-0000-000000000001', 'One', 'one'), ('10000000-0000-0000-0000-000000000002', 'Two', 'two');
-- These tests cover the full import. Pilot mode (0018) has its own file.
update public.integrations set pilot_mode = false, store_commenter_names = true where provider = 'youtube';
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'analyst'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'owner');
create temp table t (k text primary key, v jsonb) on commit drop;
grant all on t to public;
create function tests.lease() returns uuid language sql as $$ select (v ->> 'lease')::uuid from t where k = 'run' $$;
create function tests.run() returns uuid language sql as $$ select (v ->> 'id')::uuid from t where k = 'run' $$;
create function tests.src() returns uuid language sql security definer as $$ select id from public.content_sources where external_content_id = 'video000001' and workspace_id = '10000000-0000-0000-0000-000000000001' $$;
create function tests.ident(p text) returns uuid language sql security definer as $$ select id from public.social_identities where platform_user_id = p and workspace_id = '10000000-0000-0000-0000-000000000001' $$;
create function tests.page() returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('id', 'c1', 'author_name', '@asha', 'author_channel_id', 'UCasha', 'text', 'one', 'published_at', '2026-03-02T11:00:00Z'),
  jsonb_build_object('id', 'r1', 'parent_id', 'c1', 'author_name', '@bob', 'author_channel_id', 'UCbob', 'text', 'reply', 'published_at', '2026-03-03T10:00:00Z'),
  jsonb_build_object('id', 'c2', 'author_name', '@bob', 'author_channel_id', 'UCbob', 'text', 'two', 'published_at', '2026-03-04T10:00:00Z'),
  jsonb_build_object('id', 'c3', 'text', 'no author', 'published_at', '2026-03-02T12:00:00Z')) $$;
-- Starts a sync, claims it and selects the video, leaving the lease in t.
create procedure tests.begin_sync() language plpgsql as $$
begin
  perform tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
  delete from t where k in ('id', 'run');
  insert into t select 'id', to_jsonb(r) from (select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync', '{"full_refresh":true}') as id) r;
  perform tests.as_service();
  insert into t values ('run', public.claim_ingestion_run((select (v ->> 'id')::uuid from t where k = 'id')));
  perform public.upsert_youtube_videos(tests.run(), tests.lease(), jsonb_build_array(jsonb_build_object('id', 'video000001', 'title', 'First',
    'description', 'd', 'channel_id', 'UCaaaaaaaaaaaaaaaaaaaaaa', 'channel_title', 'Ch', 'published_at', '2026-03-02T10:00:00Z', 'view_count', 100, 'comment_count', 4)), null, 1);
  perform public.next_comment_source(tests.run(), tests.lease());
end $$;
grant execute on all functions in schema tests to public;
grant execute on all procedures in schema tests to public;
select tests.as_service();
select public.save_youtube_connection('10000000-0000-0000-0000-000000000001', null, '{"channel_id":"UCaaaaaaaaaaaaaaaaaaaaaa","uploads_playlist_id":"UUa","title":"Ch"}');
call tests.begin_sync();
select public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page(), null, 1);
select public.finish_ingestion_run(tests.run(), tests.lease(), 'completed');

-- ============================================================ 1. comment view
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.ok((select array_agg(o.external_comment_id order by o.external_comment_id) = '{c1,c2}' from public.v_comments c, public.comments o
                 where c.external_comment_id = 'r1' and o.id = any (c.related_comment_ids)), 'related = same author + parent, not itself');
select tests.ok((select array_agg(o.external_comment_id) = '{r1}' from public.v_comments c, public.comments o
                 where c.external_comment_id = 'c1' and o.id = any (c.related_comment_ids)), 'related = replies');
select tests.ok((select related_comment_ids = '{}' from public.v_comments where external_comment_id = 'c3'), 'no relation, empty list');

-- ============================================================ 2. erasing a commenter without a profile
select tests.throws($$select public.erase_identity(tests.ident('UCbob'))$$, '42501', 'analyst cannot erase');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select tests.throws($$select public.erase_identity(tests.ident('UCbob'))$$, '42501', 'owner without two-step verification cannot erase');
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.throws($$select public.erase_identity(tests.ident('UCbob'))$$, 'P0002', 'another workspace cannot erase or probe');
select tests.as_anon();
select tests.throws($$select public.erase_identity(gen_random_uuid())$$, '42501', 'anon cannot erase');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.throws($$select public.erase_identity(gen_random_uuid())$$, 'P0002', 'unknown commenter');
insert into t values ('bob', to_jsonb(tests.ident('UCbob')));
select tests.ok(public.erase_identity(tests.ident('UCbob')) = '{"identities":1,"comments":2}', 'owner erases a commenter and both comments');
select tests.throws($$select * from private.erased_identities$$, '42501', 'members cannot read the erased list');
select tests.as_service();
select tests.throws($$select * from private.erased_identities$$, '42501', 'neither can the functions, directly');
select tests.as_postgres();
select tests.ok((select count(*) = 1 and bool_and(id_hash !~ 'UCbob') from private.erased_identities), 'only a hash is kept');
select tests.rows($$select count(*) from audit.audit_log where record_id = (select (v #>> '{}')::uuid from t where k = 'bob') and (old_data ? 'username' or new_data ? 'username')$$, 0, 'audit keeps no name');
select tests.rows($$select count(*) from audit.audit_log where action = 'erase_person' and table_name = 'social_identities' and new_data ->> 'comments' = '2'$$, 1, 'the erasure is recorded');

call tests.begin_sync();
select tests.ok(public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page(), null, 1) = '{"fetched":2,"inserted":0}', 'the next sync skips the erased person');
select public.finish_ingestion_run(tests.run(), tests.lease(), 'completed');
select tests.as_postgres();
select tests.ok(tests.ident('UCbob') is null, 'and does not recreate the account');
select tests.rows($$select count(*) from public.comments$$, 2, 'nor the comments');

-- ============================================================ 3. erasing a person with a profile
insert into public.person_profiles (id, workspace_id, full_name) values ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Asha');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select public.link_social_identity(tests.ident('UCasha'), '40000000-0000-0000-0000-000000000001');
select tests.throws($$select public.erase_identity(tests.ident('UCasha'))$$, '55000', 'a linked commenter is erased through the profile');

-- ============================================================ 4. expiry
select tests.throws($$select private.purge_expired_youtube_data()$$, '42501', 'members cannot run the deletion');
select tests.as_service();
select tests.throws($$select private.purge_expired_youtube_data()$$, '42501', 'nor can the functions');
select tests.as_postgres();
insert into public.social_identities (workspace_id, platform, platform_user_id, username, display_name, created_at) values
  ('10000000-0000-0000-0000-000000000001', 'YouTube', 'manual', 'manual', 'Manual', now() - interval '90 days');
insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, comment_text, published_at)
  values ('10000000-0000-0000-0000-000000000001', tests.src(), tests.ident('manual'), 'comment', 'by-hand', 'not from the API', now() - interval '90 days');
insert into public.ai_analyses (workspace_id, target_type, comment_id, task, provider, model, prompt_version, status, summary)
  select workspace_id, 'comment', id, 'comment_classification', 'gemini', 'm', 'v', 'succeeded', 's' from public.comments where external_comment_id = 'c3';
select tests.ok(private.purge_expired_youtube_data() = '{}', 'fresh data is not touched');
update public.comments set last_seen_at = now() - interval '27 days' where last_seen_at is not null;
select tests.ok(private.purge_expired_youtube_data() = '{}', '27 days is still kept');
update public.comments set last_seen_at = now() - interval '29 days' where last_seen_at is not null;
update public.social_identities set created_at = now() - interval '29 days';
update public.content_sources set metadata_synced_at = now() - interval '29 days', source_type = 'YouTube Interview';
delete from audit.audit_log;
select tests.ok(private.purge_expired_youtube_data() -> '10000000-0000-0000-0000-000000000001'
                = '{"comments":2,"identities":1,"identities_cleared":1,"videos_cleared":1,"channels_cleared":0}', 'expired data is deleted');
select tests.rows($$select count(*) from public.comments$$, 1, 'a comment that never came from the API stays');
select tests.rows($$select count(*) from public.ai_analyses$$, 0, 'AI results go with their comment');
select tests.ok((select username = 'expired' and person_profile_id is not null and match_status in ('Confirmed', 'Manually linked') from public.social_identities where platform_user_id = 'UCasha'), 'a link made by a person stays, without the name');
select tests.ok((select title = 'YouTube video video000001' and description is null and view_count is null and published_at is null and source_type = 'YouTube Interview' from public.content_sources), 'video details cleared, the type set by a person stays');
select tests.rows($$select count(*) from audit.audit_log where action <> 'youtube_expiry'$$, 0, 'nothing deleted is copied to the audit log');
select tests.rows($$select count(*) from audit.audit_log where action = 'youtube_expiry' and new_data ->> 'comments' = '2'$$, 1, 'the deletion is recorded, counts only');
select tests.ok(private.purge_expired_youtube_data() = '{}', 'running it again does nothing');

call tests.begin_sync();
select public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page(), null, 1);
select tests.as_postgres();
select tests.ok((select title = 'First' and view_count = 100 from public.content_sources), 'a later sync fills the video in again');
select tests.ok((select username = '@asha' and person_profile_id is not null from public.social_identities where platform_user_id = 'UCasha'), 'and the linked account');

-- a video that is gone, or whose comments are closed
select tests.as_service();
select public.finish_comment_source(tests.run(), tests.lease(), tests.src(), 'unavailable', 'gone', null, 1);
select tests.as_postgres();
select tests.ok((select bool_and((removed_from_source_at is not null) = (last_seen_at is not null)) from public.comments), 'imported comments of a missing video are marked removed');

select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select public.erase_person('40000000-0000-0000-0000-000000000001');
select tests.as_postgres();
select tests.rows($$select count(*) from private.erased_identities$$, 2, 'erasing a person remembers the linked accounts');

-- unchanged videos are read again in time
update public.content_sources set ingestion_status = 'complete', comment_count_at_sync = comment_count, last_ingestion_run_id = null, ingestion_checked_at = now() - interval '13 days';
update public.ingestion_runs set params = '{"full_refresh":false}' where id = tests.run();
select tests.ok(not (select private.source_is_due(s, r) from public.content_sources s, public.ingestion_runs r where r.id = tests.run()), 'checked 13 days ago: skipped');
update public.content_sources set ingestion_checked_at = now() - interval '15 days';
select tests.ok((select private.source_is_due(s, r) from public.content_sources s, public.ingestion_runs r where r.id = tests.run()), 'checked 15 days ago: read again');

-- ============================================================ 4b. other workspaces, other platforms, the exact limit
insert into public.content_sources (id, workspace_id, platform, source_type, external_content_id, title, url, account_name, metadata_synced_at) values
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'YouTube', 'YouTube Video', 'video000002', 'Two', 'https://www.youtube.com/watch?v=video000002', 'Ch2', now()),
  ('50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Instagram', 'Instagram Reel', 'reel1', 'Reel', 'https://www.instagram.com/reel/reel1', 'Ch2', now() - interval '90 days');
insert into public.social_identities (id, workspace_id, platform, platform_user_id, username, display_name, created_at) values
  ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'YouTube', 'UCasha', 'asha', 'Asha', now() - interval '90 days'),
  ('60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Instagram', 'ig', 'ig', 'Ig', now() - interval '90 days'),
  ('60000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', 'Instagram', 'ig-quiet', 'quiet', 'Quiet', now() - interval '90 days');
insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, comment_text, published_at, last_seen_at) values
  ('10000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', 'comment', 'at-limit', 'x', now() - interval '1 year', now() - interval '28 days'),
  ('10000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', 'comment', 'past-limit', 'x', now() - interval '1 year', now() - interval '28 days 1 second'),
  ('10000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000002', 'comment', 'insta', 'x', now() - interval '1 year', now() - interval '90 days');
create temp table one_before on commit drop as select id from public.comments where workspace_id = '10000000-0000-0000-0000-000000000001';
select tests.ok(private.purge_expired_youtube_data() -> '10000000-0000-0000-0000-000000000002'
                = '{"comments":1,"identities":0,"identities_cleared":0,"videos_cleared":0,"channels_cleared":0}', 'only what is past 28 days goes, not at the limit');
select tests.ok((select array_agg(external_comment_id order by 1) = '{at-limit,insta}' from public.comments where workspace_id = '10000000-0000-0000-0000-000000000002'), 'Instagram data of any age stays');
select tests.rows($$select count(*) from public.social_identities where workspace_id = '10000000-0000-0000-0000-000000000002' and platform = 'Instagram' and username in ('ig', 'quiet')$$, 2, 'Instagram accounts stay, names included');
select tests.ok((select title = 'Reel' from public.content_sources where id = '50000000-0000-0000-0000-000000000002'), 'Instagram posts stay');
select tests.ok(not exists (select 1 from one_before b where not exists (select 1 from public.comments c where c.id = b.id)), 'the other workspace loses nothing');
select tests.ok((select count(*) = 1 from public.social_identities where workspace_id = '10000000-0000-0000-0000-000000000002' and platform_user_id = 'UCasha')
  and not exists (select 1 from private.erased_identities where workspace_id = '10000000-0000-0000-0000-000000000002'), 'erasing Asha in workspace one leaves workspace two alone');

-- ============================================================ 5. schedule (0017)
select tests.ok((select count(*) = 1 and min(schedule) = '30 20 * * *' and min(command) = 'select private.purge_expired_youtube_data()' from cron.job where jobname not in ('nightly-cleanup', 'meta-data-expiry')), 'exactly one job, once a day');

-- ============================================================ 6. speed: 4,000 comments, page of 1,000
set local session_replication_role = replica;
insert into public.social_identities (workspace_id, platform, platform_user_id, username, display_name)
  select '10000000-0000-0000-0000-000000000001', 'YouTube', 'S' || g, 's', 's' from generate_series(1, 2800) g;
insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, comment_text, published_at)
  select i.workspace_id, tests.src(), i.id, 'comment', 's' || g, 'x', now() - g * interval '1 minute'
  from generate_series(1, 4000) g join public.social_identities i on i.platform_user_id = 'S' || (g % 2800 + 1);
set local session_replication_role = origin;
analyze public.comments; analyze public.social_identities;
select tests.as_user('00000000-0000-0000-0000-00000000000e');
set local statement_timeout = '5s';   -- the old view needed more than 20 seconds
select tests.lives($$select count(related_comment_ids) from (select related_comment_ids from public.v_comments where workspace_id = '10000000-0000-0000-0000-000000000001' order by id limit 1000) q$$, 'the live site''s query answers quickly');
set local statement_timeout = 0;
select tests.as_postgres();

select * from tests.finish();
