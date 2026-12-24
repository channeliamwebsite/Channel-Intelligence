-- 0015: YouTube ingestion and classification. Roles, MFA, isolation, leases,
-- duplicates, edits, limits. All data here is test data and is rolled back.

-- ============================================================ fixtures
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'owner.a@example.com',   now()),
  ('00000000-0000-0000-0000-00000000000e', 'analyst.n@example.com', now()),
  ('00000000-0000-0000-0000-00000000000c', 'reviewer.r@example.com', now()),
  ('00000000-0000-0000-0000-00000000000f', 'viewer.v@example.com',  now()),
  ('00000000-0000-0000-0000-00000000000b', 'owner.b@example.com',   now());
reset role;
insert into public.workspaces (id, name, slug) values
  ('10000000-0000-0000-0000-000000000001', 'One', 'one'), ('10000000-0000-0000-0000-000000000002', 'Two', 'two');
-- These tests cover the full import. Pilot mode (0018) has its own file.
update public.integrations set pilot_mode = false, store_commenter_names = true where provider = 'youtube';
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'analyst'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'reviewer'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000f', 'viewer'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'owner');
create temp table t (k text primary key, v jsonb) on commit drop;
grant all on t to public;
create function tests.g(p text, f text) returns text language sql as $$ select v ->> f from t where k = p $$;
create function tests.lease() returns uuid language sql as $$ select (v ->> 'lease')::uuid from t where k = 'run' $$;
create function tests.run() returns uuid language sql as $$ select (v ->> 'id')::uuid from t where k = 'run' $$;
create function tests.videos(p_count int) returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('id', 'video000001', 'title', 'First', 'channel_id', 'UCaaaaaaaaaaaaaaaaaaaaaa', 'channel_title', 'Test channel', 'published_at', '2026-03-02T10:00:00Z', 'view_count', 100, 'comment_count', p_count),
  jsonb_build_object('id', 'video000002', 'title', 'Second', 'channel_id', 'UCaaaaaaaaaaaaaaaaaaaaaa', 'channel_title', 'Test channel', 'published_at', '2026-03-01T10:00:00Z'),
  jsonb_build_object('id', 'video000003', 'title', 'Old', 'channel_id', 'UCaaaaaaaaaaaaaaaaaaaaaa', 'channel_title', 'Test channel', 'published_at', '2025-03-01T10:00:00Z'),
  jsonb_build_object('id', 'not a video id', 'title', 'Bad')) $$;
create function tests.src() returns uuid language sql as $$ select (v ->> 'source_id')::uuid from t where k = 'src' $$;
create function tests.page(p_text text) returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('id', 'r1', 'parent_id', 'c1', 'author_name', '@bob', 'author_channel_id', 'UCbob', 'text', 'reply', 'published_at', '2026-03-03T10:00:00Z', 'updated_at', '2026-03-03T10:00:00Z', 'like_count', 0),
  jsonb_build_object('id', 'c1', 'author_name', '@asha', 'author_channel_id', 'UCasha', 'text', p_text, 'published_at', '2026-03-02T11:00:00Z', 'updated_at', '2026-03-02T11:00:00Z', 'like_count', 2, 'reply_count', 1),
  jsonb_build_object('id', 'c2', 'text', 'no author', 'published_at', '2026-03-02T12:00:00Z'),
  jsonb_build_object('id', 'c3', 'text', 'no author either', 'published_at', '2026-03-02T12:00:00Z')) $$;
create function tests.cid(p text) returns uuid language sql security definer as $$ select id from public.comments where external_comment_id = p $$;
create function tests.result(p text, p_cat text, p_score int) returns jsonb language sql as $$ select jsonb_build_object('id', tests.cid(p), 'label', 'x', 'category', p_cat, 'sentiment', 'Positive', 'business_intent', 'High', 'relevance_score', p_score, 'editorial_relevance', 10, 'industry', 'Finance', 'industry_keywords', '["fund"]'::jsonb, 'partnership_interest', false, 'sponsorship_interest', false, 'event_interest', false, 'advisory_interest', false, 'lead_indicators', '["asks about investing"]'::jsonb, 'suggested_opportunity', '', 'confidence', 90, 'summary', 's') $$;
grant execute on all functions in schema tests to public;

-- ============================================================ 1. who may do what
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select tests.throws($$select public.authorize_integration_action('10000000-0000-0000-0000-000000000001', 'connect')$$, '42501', 'owner without two-step verification cannot connect');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.lives($$select public.authorize_integration_action('10000000-0000-0000-0000-000000000001', 'connect')$$, 'owner with two-step verification can connect');
select tests.throws($$select public.authorize_integration_action('10000000-0000-0000-0000-000000000002', 'connect')$$, 'P0002', 'owner cannot act on another workspace');
select tests.throws($$select public.authorize_integration_action('10000000-0000-0000-0000-000000000001', 'other')$$, '22023', 'unknown action refused');
select tests.throws($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync')$$, '55000', 'no sync before a channel is connected');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.authorize_integration_action('10000000-0000-0000-0000-000000000001', 'connect')$$, '42501', 'analyst cannot connect');
select tests.lives($$select public.authorize_integration_action('10000000-0000-0000-0000-000000000001', 'sync')$$, 'analyst can sync');
select tests.throws($$select public.save_youtube_connection('10000000-0000-0000-0000-000000000001', null, '{}')$$, '42501', 'members cannot call server functions (connection)');
select tests.throws($$select public.upsert_youtube_comments(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '[]', null, 0)$$, '42501', 'members cannot call server functions (comments)');
select tests.throws($$select public.record_comment_classifications(gen_random_uuid(), gen_random_uuid(), 'm', 'v', '[]', '[]', 0, 0)$$, '42501', 'members cannot call server functions (AI)');
select tests.throws($$select public.claim_ingestion_run(gen_random_uuid())$$, '42501', 'members cannot claim jobs');
select tests.throws($$insert into public.ingestion_runs (workspace_id) values ('10000000-0000-0000-0000-000000000001')$$, '42501', 'members cannot insert jobs directly');
select tests.throws($$update public.content_sources set view_count = 1$$, '42501', 'members cannot write imported figures');
select tests.as_user('00000000-0000-0000-0000-00000000000f');
select tests.throws($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync')$$, '42501', 'viewer cannot sync');
select tests.as_user('00000000-0000-0000-0000-00000000000c');
select tests.throws($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'comment_classification')$$, '42501', 'reviewer cannot classify');
select tests.as_anon();
select tests.throws($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync')$$, '42501', 'anon cannot sync');
select tests.throws($$select public.ingestion_overview('10000000-0000-0000-0000-000000000001')$$, '42501', 'anon cannot read totals');

-- ============================================================ 2. connection
select tests.as_service();
select tests.throws($$select public.save_youtube_connection('10000000-0000-0000-0000-000000000001', null, '{"channel_id":"bad","uploads_playlist_id":"UU"}')$$, '22023', 'malformed channel refused');
select tests.lives($$select public.save_youtube_connection('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '{"channel_id":"UCaaaaaaaaaaaaaaaaaaaaaa","uploads_playlist_id":"UUaaaaaaaaaaaaaaaaaaaaaa","title":"Test channel"}')$$, 'server saves the connection');
select tests.as_postgres();
select tests.ok((select status = 'Connected' and account_label = 'Test channel' from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000001' and provider = 'youtube'), 'status is Connected with the channel name');
select tests.ok((select status = 'Not Configured' from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000002' and provider = 'youtube'), 'other workspace is unaffected');
select tests.throws($$update public.integrations set config = '{"api_key":"x"}' where provider = 'youtube'$$, '23514', 'a key can never be stored in config');

-- ============================================================ 3. jobs and leases
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync', '{"from":"2026-05-01","to":"2026-04-01"}')$$, '22023', 'reversed dates refused');
insert into t select 'id', to_jsonb(r) from (select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync', '{"from":"2026-01-01","junk":"x"}') as id) r;
select tests.throws($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync')$$, '55000', 'second sync refused while one is active');
select tests.rows($$select count(*) from public.ingestion_runs$$, 1, 'member sees the job');
select tests.ok((select not params ? 'junk' and (params ->> 'include_comments')::boolean from public.ingestion_runs), 'only known settings are kept');
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.rows($$select count(*) from public.ingestion_runs$$, 0, 'other workspace cannot see the job');
select tests.throws($$select public.cancel_ingestion_run((select (v ->> 'id')::uuid from t where k = 'id'))$$, 'P0002', 'other workspace cannot cancel it');
select tests.as_service();
insert into t values ('run', public.claim_ingestion_run((select (v ->> 'id')::uuid from t where k = 'id')));
select tests.ok(tests.lease() is not null and (tests.g('run', 'quota_left'))::int = 8000, 'worker gets a lease and the daily budget');
select tests.ok(public.claim_ingestion_run(tests.run()) is null, 'a second worker gets nothing');
select tests.throws($$select public.upsert_youtube_videos(tests.run(), gen_random_uuid(), '[]', null, 1)$$, '55000', 'a wrong lease cannot write');
select tests.throws($$select public.save_youtube_connection('10000000-0000-0000-0000-000000000001', null, '{"channel_id":"UCbbbbbbbbbbbbbbbbbbbbbb","uploads_playlist_id":"UUb"}')$$, '55000', 'channel cannot change during a sync');

-- ============================================================ 4. videos
select tests.ok(public.upsert_youtube_videos(tests.run(), tests.lease(), tests.videos(3), '{"phase":"videos","page":"p2"}', 2) = 3, 'three videos stored, malformed id ignored');
select tests.ok(public.upsert_youtube_videos(tests.run(), tests.lease(), tests.videos(3), null, 2) = 3, 'same page again is accepted');
select tests.as_postgres();
select tests.rows($$select count(*) from public.content_sources$$, 3, 'no duplicate videos');
select tests.ok((select source_type = 'YouTube Video' and view_count = 100 and like_count is null from public.content_sources where external_content_id = 'video000001'), 'missing figures stay empty, no type is assumed');
select tests.ok((select quota_units_used = 4 from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000001' and provider = 'youtube'), 'API units are counted');
select tests.rows($$select count(*) from audit.audit_log where table_name = 'content_sources'$$, 0, 'bulk import does not flood the audit log');
update public.content_sources set source_type = 'YouTube Interview' where external_content_id = 'video000001';
select tests.rows($$select count(*) from audit.audit_log where table_name = 'content_sources'$$, 1, 'other edits are still audited');

-- ============================================================ 5. comments
select tests.as_service();
insert into t values ('src', public.next_comment_source(tests.run(), tests.lease()));
select tests.ok(tests.g('src', 'video_id') = 'video000001', 'newest video first');
select tests.ok(public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page('  Invest? ❤ മലയാളം '), null, 1) = '{"fetched":4,"inserted":4}', 'four new comments');
select tests.ok(public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page('  Invest? ❤ മലയാളം '), null, 1) = '{"fetched":4,"inserted":0}', 'same page again adds nothing');
select tests.as_postgres();
select tests.rows($$select count(*) from public.comments$$, 4, 'no duplicate comments');
select tests.ok((select comment_text = '  Invest? ❤ മലയാളം ' from public.comments where external_comment_id = 'c1'), 'original text kept exactly');
select tests.ok((select r.parent_comment_id = p.id and r.interaction_type = 'reply' from public.comments r, public.comments p where r.external_comment_id = 'r1' and p.external_comment_id = 'c1'), 'reply linked to its parent, even when listed first');
select tests.rows($$select count(*) from public.social_identities where is_placeholder and display_name = 'Unknown author' and public_profile_url is null$$, 2, 'two unknown authors stay two, nothing invented');
select tests.ok((select bool_and(processing_status = 'Pending Classification' and category is null) from public.comments), 'new comments wait for classification');

-- comments of another workspace cannot be reached through this job
select tests.as_service();
select tests.throws($$select public.upsert_youtube_comments(tests.run(), tests.lease(), gen_random_uuid(), '[]', null, 0)$$, '22023', 'a video outside the job is refused');

-- a complete pass notices comments that are gone
select public.finish_comment_source(tests.run(), tests.lease(), tests.src(), 'complete', null, now() + interval '1 second', 0);
select tests.as_postgres();
select tests.rows($$select count(*) from public.comments where removed_from_source_at is not null$$, 4, 'comments not seen in a complete pass are marked, not deleted');
update public.comments set removed_from_source_at = null;
select tests.as_service();
insert into t values ('src2', public.next_comment_source(tests.run(), tests.lease()));
select tests.ok(tests.g('src2', 'video_id') = 'video000002', 'next video, not the same one twice');
select public.finish_comment_source(tests.run(), tests.lease(), (tests.g('src2', 'source_id'))::uuid, 'comments_disabled', 'Comments are turned off', null, 1);
select tests.ok(public.next_comment_source(tests.run(), tests.lease()) is null, 'video outside the date range is not read');
select public.finish_ingestion_run(tests.run(), tests.lease(), 'completed');
select tests.throws($$select public.save_run_progress(tests.run(), tests.lease(), null, 1)$$, '55000', 'a finished job accepts no more writes');
select tests.as_postgres();
select tests.ok((select status = 'succeeded' and videos_processed = 2 and items_total = 2 and items_inserted = 4 from public.ingestion_runs), 'job totals are right');
select tests.ok((select last_synced_at is not null from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000001' and provider = 'youtube'), 'last successful sync recorded');

-- ============================================================ 6. skip unchanged, stop and resume
select tests.as_user('00000000-0000-0000-0000-00000000000e');
update t set v = to_jsonb(r) from (select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync', '{"from":"2026-01-01"}') as id) r where k = 'id';
select tests.as_service();
update t set v = public.claim_ingestion_run((select (v ->> 'id')::uuid from t where k = 'id')) where k = 'run';
select tests.ok(public.next_comment_source(tests.run(), tests.lease()) is null, 'unchanged videos are skipped');
select public.upsert_youtube_videos(tests.run(), tests.lease(), tests.videos(9), null, 2);
select tests.ok(public.next_comment_source(tests.run(), tests.lease()) ->> 'video_id' = 'video000001', 'a video with new comments is read again');
select tests.as_postgres();
select tests.ok((select source_type = 'YouTube Interview' from public.content_sources where external_content_id = 'video000001'), 'a type set by a person survives a sync');
select tests.as_service();
select public.finish_ingestion_run(tests.run(), tests.lease(), 'quota_exhausted', 'Daily quota used', 1);
select tests.as_user('00000000-0000-0000-0000-00000000000f');
select tests.throws($$select public.resume_ingestion_run(tests.run())$$, '42501', 'viewer cannot resume');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.ok((select status = 'Connected' and last_error = 'Daily quota used' from public.integrations where provider = 'youtube'), 'running out of quota does not break the connection');
select tests.lives($$select public.resume_ingestion_run(tests.run())$$, 'analyst can resume');
select tests.as_service();
update t set v = public.claim_ingestion_run(tests.run()) where k = 'run';
select tests.ok(v -> 'cursor' ->> 'video_id' = 'video000001', 'resume continues at the saved place') from t where k = 'run';
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.resume_ingestion_run(tests.run())$$, '55000', 'a running job cannot be resumed');
select tests.lives($$select public.cancel_ingestion_run(tests.run())$$, 'analyst can cancel');
select tests.throws($$select public.resume_ingestion_run(tests.run())$$, '55000', 'a cancelled job cannot be resumed');
select tests.as_service();
select tests.throws($$select public.save_run_progress(tests.run(), tests.lease(), null, 1)$$, '55000', 'cancel stops the worker');
select tests.as_postgres();
insert into public.ingestion_runs (id, workspace_id, status, lease_token, lease_expires_at) values ('90000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'running', gen_random_uuid(), now() - interval '1 minute');
insert into public.ingestion_runs (id, workspace_id, kind, slices) values ('90000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'comment_classification', 400);
select tests.as_service();
select tests.ok(public.claim_ingestion_run('90000000-0000-0000-0000-000000000001') is not null, 'an abandoned job can be taken over');
select tests.ok(public.claim_ingestion_run('90000000-0000-0000-0000-000000000002') is null, 'a job stops at the step limit');
select tests.as_postgres();
select tests.ok((select outcome_code = 'step_limit' from public.ingestion_runs where id = '90000000-0000-0000-0000-000000000002'), 'and says why');

-- ============================================================ 7. classification
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.throws($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000002', 'comment_classification')$$, '55000', 'nothing to classify is an error, not an empty job');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
update t set v = to_jsonb(r) from (select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'comment_classification', '{"max_items":3}') as id) r where k = 'id';
select tests.as_service();
update t set v = public.claim_ingestion_run((select (v ->> 'id')::uuid from t where k = 'id')) where k = 'run';
insert into t values ('batch', public.claim_comments_for_classification(tests.run(), tests.lease(), 10));
select tests.ok(jsonb_array_length((select v -> 'comments' from t where k = 'batch')) = 3, 'the job cap limits the batch');
select tests.as_postgres();
update public.comments set classification_claimed_until = null;
update public.comments set classification_claimed_until = now() + interval '1 minute' where external_comment_id in ('c1', 'c2', 'c3');
select tests.as_service();
select public.record_comment_classifications(tests.run(), tests.lease(), 'gemini-test', 'v1',
  jsonb_build_array(tests.result('c1', 'Investment Interest', 80), tests.result('c2', 'Irrelevant/Spam', 99), tests.result('r1', 'Event Interest', 50)),
  jsonb_build_array(jsonb_build_object('id', tests.cid('c3'), 'error', 'blocked')), 100, 20);
select tests.as_postgres();
select tests.ok((select processing_status = 'Classified' and is_business_relevant and category = 'Investment Interest' from public.comments where external_comment_id = 'c1'), 'classified and above the threshold');
select tests.ok((select processing_status = 'Filtered Out' and not is_business_relevant from public.comments where external_comment_id = 'c2'), 'spam is never business relevant, whatever the score');
select tests.ok((select processing_status = 'Pending Classification' from public.comments where external_comment_id = 'r1'), 'a comment that was not handed out is not changed');
select tests.ok((select processing_status = 'Pending Classification' and classification_attempts = 1 and classification_error = 'blocked' from public.comments where external_comment_id = 'c3'), 'a failure keeps the comment pending with the reason');
select tests.ok((select a.model = 'gemini-test' and a.created_at is not null and a.confidence = 90 from public.ai_analyses a join public.comments c on c.classification_analysis_id = a.id where c.external_comment_id = 'c1'), 'model, time and confidence recorded');
select tests.rows($$select count(*) from public.ai_analyses where status = 'failed'$$, 1, 'the failure is in the history');
select tests.ok((select comment_text = '  Invest? ❤ മലയാളം ' from public.comments where external_comment_id = 'c1'), 'AI never touches the source text');
select tests.rows($$select (select count(*) from public.qualified_leads) + (select count(*) from public.research_jobs) + (select count(*) from public.person_profiles)$$, 0, 'AI creates no leads, research or profiles');
select tests.ok((select items_fetched = 3 and items_inserted = 2 and items_failed = 1 and input_tokens = 100 from public.ingestion_runs where kind = 'comment_classification' and workspace_id = '10000000-0000-0000-0000-000000000001'), 'job counts are right');
select tests.as_service();
select tests.ok(public.claim_comments_for_classification(tests.run(), tests.lease(), 10) ->> 'reason' = 'job_limit', 'job stops at its cap');
select tests.as_postgres();
update public.ingestion_runs set params = '{"max_items":100}' where id = tests.run();
update public.workspaces set ai_daily_classification_limit = 3 where id = '10000000-0000-0000-0000-000000000001';
select tests.as_service();
select tests.ok(public.claim_comments_for_classification(tests.run(), tests.lease(), 10) ->> 'reason' = 'daily_limit', 'the daily workspace limit is enforced');
select tests.as_postgres();
update public.workspaces set ai_daily_classification_limit = 2000;
update public.comments set classification_attempts = 3 where external_comment_id = 'c3';
update public.comments set removed_from_source_at = now() where external_comment_id = 'r1';
select tests.as_service();
select tests.ok(public.claim_comments_for_classification(tests.run(), tests.lease(), 10) ->> 'reason' = 'none', 'three failures, or removed from YouTube: not sent again');
select public.finish_ingestion_run(tests.run(), tests.lease(), 'completed');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.ok((select (o ->> 'comments')::int = 4 and (o ->> 'classification_failed')::int = 1 and (o ->> 'pending')::int = 0 and (o ->> 'videos')::int = 3
                 from public.ingestion_overview('10000000-0000-0000-0000-000000000001') o), 'totals for the dashboard');
select tests.lives($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'comment_classification', '{"retry_failed":true}')$$, 'failed comments can be retried on request');
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.ok((select (o ->> 'comments')::int = 0 from public.ingestion_overview('10000000-0000-0000-0000-000000000001') o), 'totals of another workspace are empty');

-- ============================================================ 8. edited comments
select tests.as_postgres();
update public.comments set comment_text = 'edited' where external_comment_id = 'c1';
select tests.ok((select processing_status = 'Pending Classification' and category is null and not is_business_relevant from public.comments where external_comment_id = 'c1'), 'an edited comment is classified again');
update public.comments set relevance_overridden_at = now() where external_comment_id = 'c2';
update public.comments set comment_text = 'edited' where external_comment_id = 'c2';
select tests.ok((select processing_status = 'Filtered Out' from public.comments where external_comment_id = 'c2'), 'a decision made by a person is kept');

-- ============================================================ 9. disconnect
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.disconnect_youtube('10000000-0000-0000-0000-000000000001')$$, '42501', 'analyst cannot disconnect');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.lives($$select public.disconnect_youtube('10000000-0000-0000-0000-000000000001')$$, 'owner can disconnect');
select tests.ok((select status = 'Not Configured' and config = '{}' from public.integrations where provider = 'youtube'), 'connection cleared');
select tests.rows($$select count(*) from public.comments$$, 4, 'imported comments are kept');
select tests.as_postgres();

select * from tests.finish();
