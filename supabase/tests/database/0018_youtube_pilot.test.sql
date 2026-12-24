-- 0018: the restricted first import. All data here is test data and is rolled back.

-- ============================================================ fixtures
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'owner.a@example.com',   now()),
  ('00000000-0000-0000-0000-00000000000d', 'admin.d@example.com',   now()),
  ('00000000-0000-0000-0000-00000000000e', 'analyst.n@example.com', now());
reset role;
insert into public.workspaces (id, name, slug) values ('10000000-0000-0000-0000-000000000001', 'One', 'one');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'admin'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'analyst');
create temp table t (k text primary key, v jsonb) on commit drop;
grant all on t to public;
create function tests.lease() returns uuid language sql as $$ select (v ->> 'lease')::uuid from t where k = 'run' $$;
create function tests.run() returns uuid language sql as $$ select (v ->> 'id')::uuid from t where k = 'run' $$;
create function tests.src() returns uuid language sql security definer as $$ select id from public.content_sources where external_content_id = 'video000001' $$;
create function tests.start(p jsonb) returns uuid language sql as $$ select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'youtube_sync', p) $$;
create function tests.good(p jsonb default '{}') returns jsonb language sql as $$
  select '{"video_ids":["video000001"],"from":"2026-03-01","to":"2026-03-31","include_comments":true,"max_comments":3}'::jsonb || p $$;
create function tests.page(p_prefix text, p_n int) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('id', p_prefix || n, 'author_name', '@person' || n, 'author_channel_id', 'UCperson' || n,
    'author_avatar_url', 'https://example.com/a.jpg', 'text', 'text ' || n, 'published_at', '2026-03-05T10:00:00Z') order by n) from generate_series(1, p_n) n $$;
create function tests.vid(p_id text, p_day text, p_ch text default 'UCaaaaaaaaaaaaaaaaaaaaaa') returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'title', 'T', 'channel_id', p_ch, 'published_at', p_day, 'comment_count', 9) $$;
grant execute on all functions in schema tests to public;

-- ============================================================ 1. pilot mode is on without anyone setting it
select tests.ok((select pilot_mode and not store_commenter_names from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000001' and provider = 'youtube'), 'a new workspace starts in pilot mode, without names');
select tests.ok(private.youtube_pilot(gen_random_uuid()), 'a missing setting counts as pilot mode');
select tests.as_service();
select public.save_youtube_connection('10000000-0000-0000-0000-000000000001', null, '{"channel_id":"UCaaaaaaaaaaaaaaaaaaaaaa","uploads_playlist_id":"UUa","title":"Secret Title","handle":"@secret","thumbnail_url":"https://example.com/t.jpg"}');

-- ============================================================ 2. who
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select tests.start(tests.good())$$, '42501', 'analyst cannot start');
select tests.throws($$update public.integrations set pilot_mode = false$$, '42501', 'members cannot switch the pilot off');
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');
select tests.throws($$select tests.start(tests.good())$$, '42501', 'admin cannot start');
select tests.throws($$update public.integrations set pilot_mode = false$$, '42501', 'not even an admin');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select tests.throws($$select tests.start(tests.good())$$, '42501', 'owner needs two-step verification');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.throws($$select public.start_ingestion_run('10000000-0000-0000-0000-000000000001', 'comment_classification')$$, '55000', 'AI classification is off');
select tests.throws($$select public.refresh_youtube_channel('10000000-0000-0000-0000-000000000001', '{}')$$, '42501', 'members cannot write channel details');
select tests.throws($$select private.youtube_pilot(gen_random_uuid())$$, '42501', 'helper is internal');

-- ============================================================ 3. what must be stated
select tests.throws($$select tests.start('{}')$$, '22023', 'the old request (whole channel) is refused');
select tests.throws($$select tests.start(tests.good() - 'video_ids')$$, '22023', 'no videos');
select tests.throws($$select tests.start(tests.good('{"video_ids":null}'))$$, '22023', 'null videos');
select tests.throws($$select tests.start(tests.good('{"video_ids":[]}'))$$, '22023', 'empty list');
select tests.throws($$select tests.start(tests.good('{"video_ids":["video000001","video000002","video000003"]}'))$$, '22023', 'three videos');
select tests.throws($$select tests.start(tests.good('{"video_ids":["nope"]}'))$$, '22023', 'not an ID');
select tests.throws($$select tests.start(tests.good('{"video_ids":[null]}'))$$, '22023', 'not text');
select tests.throws($$select tests.start(tests.good('{"video_ids":"video000001"}'))$$, '22023', 'not a list');
select tests.throws($$select tests.start(tests.good() - 'from')$$, '22023', 'no start date');
select tests.throws($$select tests.start(tests.good() - 'to')$$, '22023', 'no end date');
select tests.throws($$select tests.start(tests.good('{"to":"2026-04-01"}'))$$, '22023', '32 days');
select tests.throws($$select tests.start(tests.good() - 'max_comments')$$, '22023', 'no limit');
select tests.throws($$select tests.start(tests.good('{"max_comments":0}'))$$, '22023', 'limit 0');
select tests.throws($$select tests.start(tests.good('{"max_comments":101}'))$$, '22023', 'limit 101');
select tests.throws($$select tests.start(tests.good('{"max_comments":1.5}'))$$, '22P02', 'limit 1.5');
select tests.throws($$select tests.start(tests.good('{"full_refresh":true}'))$$, '22023', 're-reading everything');
select tests.throws($$select tests.start(tests.good('{"max_coments":3}'))$$, '22023', 'a misspelt setting is refused, not ignored');
select tests.throws($$select tests.start(tests.good('{"source_id":null}'))$$, '22023', 'other ways to choose a video are refused');
select tests.rows($$select count(*) from public.ingestion_runs$$, 0, 'none of these left a job behind');
insert into t select 'id', to_jsonb(tests.start(tests.good('{"video_ids":["video000001","video000001"]}') - 'include_comments' - 'max_comments'));
select tests.ok((select params = '{"video_ids":["video000001"],"from":"2026-03-01","to":"2026-03-31","include_comments":false,"full_refresh":false}' from public.ingestion_runs), 'comments are off unless asked for');

-- ============================================================ 4. stopping and resuming
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.lives($$select public.cancel_ingestion_run((select id from public.ingestion_runs))$$, 'an analyst can still stop an import');
select tests.as_postgres();
insert into public.ingestion_runs (id, workspace_id, integration_id, kind, status, outcome_code, error, params)
select '90000000-0000-0000-0000-000000000001', workspace_id, id, 'youtube_sync', 'failed', 'quota_exhausted', 'x', '{"include_comments":true}' from public.integrations where provider = 'youtube';
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.throws($$select public.resume_ingestion_run('90000000-0000-0000-0000-000000000001')$$, '55000', 'an unlimited job cannot be resumed');

-- ============================================================ 5. the database keeps the limits by itself
delete from t;
insert into t select 'id', to_jsonb(tests.start(tests.good()));
select tests.as_service();
insert into t values ('run', public.claim_ingestion_run((select (v #>> '{}')::uuid from t where k = 'id')));
select tests.ok(public.upsert_youtube_videos(tests.run(), tests.lease(), jsonb_build_array(tests.vid('video000002', '2026-03-05T10:00:00Z')), null, 0) = 0, 'a video that was not chosen is not stored');
select tests.ok(public.upsert_youtube_videos(tests.run(), tests.lease(), jsonb_build_array(tests.vid('video000001', '2026-04-01T00:00:00Z')), null, 0) = 0, 'nor one outside the dates');
select tests.ok(public.upsert_youtube_videos(tests.run(), tests.lease(), jsonb_build_array(tests.vid('video000001', '2026-03-05T10:00:00Z', 'UCother')), null, 0) = 0, 'nor one of another channel');
select tests.ok(public.upsert_youtube_videos(tests.run(), tests.lease(), jsonb_build_array(tests.vid('video000001', '2026-03-31T23:59:59Z')), null, 0) = 1, 'the chosen one is');
select tests.ok(public.next_comment_source(tests.run(), tests.lease()) ->> 'video_id' = 'video000001', 'its comments are read');
select tests.ok(public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page('a', 2), null, 0) = '{"fetched":2,"inserted":2,"limit_reached":false,"cut":false}', 'below the limit');
select tests.ok(public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page('b', 50), null, 0) = '{"fetched":1,"inserted":1,"limit_reached":true,"cut":true}', 'cut at the limit');
select tests.ok(public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page('c', 50), null, 0) = '{"fetched":0,"inserted":0,"limit_reached":true,"cut":true}', 'nothing after it');
select tests.lives($$select public.finish_comment_source(tests.run(), tests.lease(), tests.src(), 'limited', null, null, 0)$$, 'the video is marked as limited');
select public.finish_ingestion_run(tests.run(), tests.lease(), 'comment_limit');
select tests.as_postgres();
select tests.ok((select count(*) = 3 and bool_and(removed_from_source_at is null) from public.comments), 'three comments, none marked as removed');
select tests.ok((select status = 'succeeded' and outcome_code = 'comment_limit' from public.ingestion_runs where id = tests.run()), 'the job says why it ended');

-- ============================================================ 6. commenters without details
select tests.ok((select count(*) = 2 and bool_and(platform_user_id ~ '^hashed:[0-9a-f]{64}$' and display_name ~ '^YouTube commenter [0-9a-f]{6}$'
  and avatar_url is null and public_profile_url is null and person_profile_id is null) from public.social_identities), 'one code per commenter, nothing else');
select tests.ok(not exists (select 1 from public.social_identities i where i::text ~ 'person[0-9]|UCperson'), 'no name or channel id anywhere in the row');
select tests.rows($$select (select count(*) from public.person_profiles) + (select count(*) from public.qualified_leads) + (select count(*) from public.research_jobs) + (select count(*) from public.ai_analyses)$$, 0, 'no profile, lead, research or AI result');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.lives($$select public.erase_identity((select social_identity_id from public.comments where external_comment_id = 'a1'))$$, 'a commenter without details can be erased');
delete from t;
insert into t select 'id', to_jsonb(tests.start(tests.good()));
select tests.as_service();
insert into t values ('run', public.claim_ingestion_run((select (v #>> '{}')::uuid from t where k = 'id')));
select public.next_comment_source(tests.run(), tests.lease());
select tests.ok(public.upsert_youtube_comments(tests.run(), tests.lease(), tests.src(), tests.page('a', 2), null, 0) ->> 'fetched' = '1', 'and is not imported again');

-- ============================================================ 7. channel details and audit log
select tests.as_postgres();
select tests.ok(exists (select 1 from audit.audit_log where table_name = 'integrations' and 'account_label' = any (changed_fields)), 'connecting is still audited');
select tests.ok(not exists (select 1 from audit.audit_log a where a::text ~ 'Secret Title|@secret|t\.jpg'), 'without the channel name, handle or picture');
delete from public.content_sources where external_content_id = 'video000001';
select tests.ok((select old_data ->> 'title' = '[not kept]' and old_data ->> 'external_content_id' = 'video000001' from audit.audit_log where table_name = 'content_sources' and action = 'DELETE'), 'deleting an imported video keeps no title');
insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
values ('10000000-0000-0000-0000-000000000001', 'Instagram', 'Instagram Reel', 'By hand', 'https://instagram.com/p/x', 'x', 'me');
select tests.ok((select new_data ->> 'title' = 'By hand' from audit.audit_log where table_name = 'content_sources' and action = 'INSERT' and new_data ->> 'external_content_id' = 'x'), 'sources added by hand are audited in full');
select tests.ok(private.purge_expired_youtube_data() = '{}', 'fresh channel details stay');
update public.integrations set channel_synced_at = now() - interval '29 days' where provider = 'youtube';
select tests.as_service();
select public.refresh_youtube_channel('10000000-0000-0000-0000-000000000001', '{"channel_id":"UCother","title":"Wrong"}');
select tests.as_postgres();
select tests.ok((select account_label = 'Secret Title' and channel_synced_at < now() - interval '28 days' from public.integrations where provider = 'youtube'), 'another channel refreshes nothing');
select tests.ok(private.purge_expired_youtube_data() #>> '{10000000-0000-0000-0000-000000000001,channels_cleared}' = '1', 'old channel details are cleared');
select tests.ok((select account_label is null and config = '{"channel_id":"UCaaaaaaaaaaaaaaaaaaaaaa","uploads_playlist_id":"UUa"}' and status = 'Connected' from public.integrations where provider = 'youtube'), 'the connection itself stays');
select tests.ok(private.purge_expired_youtube_data() = '{}', 'once');
select tests.as_service();
select public.refresh_youtube_channel('10000000-0000-0000-0000-000000000001', '{"channel_id":"UCaaaaaaaaaaaaaaaaaaaaaa","title":"New"}');
select tests.as_postgres();
select tests.ok((select account_label = 'New' and channel_synced_at > now() - interval '1 day' from public.integrations where provider = 'youtube'), 'a connection test fills them in again');

select tests.as_postgres();

select * from tests.finish();
