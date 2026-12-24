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
select tests.ok((select old_data ->> 'title' = '[not kept]' and old_data ->> 'external_content_id' = '[not kept]' and old_data::text !~ 'video000001|UCaaaa' from audit.audit_log where table_name = 'content_sources' and action = 'DELETE'), 'deleting an imported video keeps no title, ID or link');
select tests.ok(not exists (select 1 from audit.audit_log a where a::text ~ 'UCaaaaaaaa'), 'no channel ID in the audit log');
insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
values ('10000000-0000-0000-0000-000000000001', 'Instagram', 'Instagram Reel', 'By hand', 'https://instagram.com/p/x', 'x', 'me');
select tests.ok((select new_data ->> 'title' = 'By hand' from audit.audit_log where table_name = 'content_sources' and action = 'INSERT' and new_data ->> 'external_content_id' = 'x'), 'sources added by hand are audited in full');
select tests.ok(private.purge_expired_youtube_data() = '{}', 'fresh channel details stay');
update public.integrations set channel_synced_at = now() - interval '29 days' where provider = 'youtube';
select tests.as_service();
select public.refresh_youtube_channel('10000000-0000-0000-0000-000000000001', '{"channel_id":"UCother","title":"Wrong"}');
select tests.as_postgres();
select tests.ok((select account_label = 'Secret Title' and channel_synced_at < now() - interval '28 days' from public.integrations where provider = 'youtube'), 'another channel refreshes nothing');
insert into public.content_sources (id, workspace_id, platform, source_type, external_content_id, title, url, account_name, channel_external_id, metadata_synced_at, from_youtube)
values ('50000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Video', 'video000009', 'Fresh', 'https://www.youtube.com/watch?v=video000009', 'C', 'UCaaaaaaaaaaaaaaaaaaaaaa', now(), true);
select tests.ok(private.purge_expired_youtube_data() #>> '{10000000-0000-0000-0000-000000000001,channels_cleared}' = '1', 'old channel details are cleared');
select tests.ok((select account_label is null and config = '{"channel_id":"UCaaaaaaaaaaaaaaaaaaaaaa","uploads_playlist_id":"UUa"}' and status = 'Connected' from public.integrations where provider = 'youtube'), 'the connection stays while a sync has confirmed the channel');
select tests.ok(private.purge_expired_youtube_data() = '{}', 'once');
select tests.as_service();
select public.refresh_youtube_channel('10000000-0000-0000-0000-000000000001', '{"channel_id":"UCaaaaaaaaaaaaaaaaaaaaaa","title":"New"}');
select tests.as_postgres();
select tests.ok((select account_label = 'New' and channel_synced_at > now() - interval '1 day' from public.integrations where provider = 'youtube'), 'a connection test fills them in again');

-- ============================================================ 8. IDs expire too
select tests.as_postgres();
delete from t;
create function tests.stored(p text) returns bigint language sql as $$
  select (select count(*) from public.content_sources x where x::text ~ p) + (select count(*) from public.comments x where x::text ~ p)
       + (select count(*) from public.ingestion_runs x where x::text ~ p) + (select count(*) from public.integrations x where x::text ~ p)
       + (select count(*) from public.social_identities x where x::text ~ p) + (select count(*) from audit.audit_log x where x::text ~ p) $$;
delete from public.ingestion_runs;
-- one job of each kind: finished, failed with a saved position, and one that stands still
insert into public.ingestion_runs (id, workspace_id, integration_id, kind, status, outcome_code, error, params, cursor, created_at, finished_at, updated_at)
select x.id::uuid, i.workspace_id, i.id, 'youtube_sync', x.st::public.run_status, x.code, x.err, '{"video_ids":["video000009"],"include_comments":true,"max_comments":3}',
       '{"video_id":"video000009","threads":[{"id":"thread9"}]}', now() - interval '29 days', x.fin, x.upd
from public.integrations i, (values
  ('90000000-0000-0000-0000-000000000011', 'succeeded', 'completed', null, now() - interval '29 days', now() - interval '29 days'),
  ('90000000-0000-0000-0000-000000000012', 'failed', 'video_not_allowed', 'Video video000009 is private', now() - interval '29 days', now() - interval '29 days'),
  ('90000000-0000-0000-0000-000000000013', 'failed', 'x', 'Recent', now() - interval '27 days', now()),
  ('90000000-0000-0000-0000-000000000014', 'running', null, null, null, now() - interval '29 days')) as x(id, st, code, err, fin, upd)
where i.provider = 'youtube';
-- the video: one comment the sync still confirms, and one row typed in by a member
insert into public.social_identities (id, workspace_id, platform, platform_user_id, username, display_name)
values ('60000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000001', 'YouTube', 'hashed:z', 'z', 'z');
insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, comment_text, published_at, last_seen_at)
values ('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000009', '60000000-0000-0000-0000-000000000009', 'comment', 'fresh9', 'x', now(), now());
insert into public.content_sources (workspace_id, platform, source_type, external_content_id, title, url, account_name, channel_external_id, metadata_synced_at)
values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Video', 'typedbyhand', 'Mine', 'https://www.youtube.com/watch?v=typedbyhand', 'C', 'UCaaaaaaaaaaaaaaaaaaaaaa', now() - interval '29 days');
update public.content_sources set metadata_synced_at = now() - interval '27 days', ingestion_error = 'video000009 failed' where external_content_id = 'video000009';
update public.integrations set channel_synced_at = now() - interval '27 days' where provider = 'youtube';
insert into t select 'purge', private.purge_expired_youtube_data() -> '10000000-0000-0000-0000-000000000001';
select tests.ok((select v ->> 'jobs_cleared' = '3' and not v ? 'videos_deleted' and not v ? 'connections_expired' from t where k = 'purge'), 'three old jobs are cleared, a video and channel of 27 days stay');
select tests.ok((select params ? 'video_ids' and error = 'Recent' and cursor is not null from public.ingestion_runs where id = '90000000-0000-0000-0000-000000000013'), 'a recent job keeps its details');
select tests.ok((select status = 'failed' and outcome_code = 'expired' and finished_at is not null from public.ingestion_runs where id = '90000000-0000-0000-0000-000000000014'), 'a job that stood still is closed');
select tests.rows($$select count(*) from public.ingestion_runs x where x.params ? 'expired' and x::text ~ 'video000009|thread9'$$, 0, 'no ID is left in the old ones');
select tests.ok((select external_content_id = 'typedbyhand' and title = 'YouTube video typedbyhand' and channel_external_id is null from public.content_sources where platform = 'YouTube' and not from_youtube), 'a row typed in by a member stays, without YouTube details');
update public.integrations set pilot_mode = false where provider = 'youtube';
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.throws($$select public.resume_ingestion_run('90000000-0000-0000-0000-000000000012')$$, '55000', 'a cleared job cannot be resumed, so it can never read the whole channel');
select tests.as_postgres();
update public.integrations set pilot_mode = true where provider = 'youtube';

update public.content_sources set metadata_synced_at = now() - interval '29 days' where from_youtube;
select tests.ok(not private.purge_expired_youtube_data() -> '10000000-0000-0000-0000-000000000001' ? 'videos_deleted', 'a video with a confirmed comment is kept');
select tests.ok((select title = 'YouTube video video000009' and ingestion_error is null and channel_external_id is null from public.content_sources where from_youtube), 'but without details');
update public.comments set last_seen_at = now() - interval '29 days';
update public.social_identities set created_at = now() - interval '29 days';
update public.ingestion_runs set finished_at = now() - interval '29 days';
update public.integrations set channel_synced_at = now() - interval '29 days', last_error = 'video000009 failed' where provider = 'youtube';
insert into public.ingestion_runs (id, workspace_id, integration_id, kind, status) select '90000000-0000-0000-0000-000000000015', workspace_id, id, 'youtube_sync', 'queued' from public.integrations where provider = 'youtube';
update public.content_sources set last_ingestion_run_id = '90000000-0000-0000-0000-000000000015' where from_youtube;
select tests.ok(not private.purge_expired_youtube_data() -> '10000000-0000-0000-0000-000000000001' ?| array['videos_deleted', 'connections_expired'], 'nothing is taken away from a job in progress');
delete from public.ingestion_runs where id = '90000000-0000-0000-0000-000000000015';
insert into t select 'last', private.purge_expired_youtube_data() -> '10000000-0000-0000-0000-000000000001';
select tests.ok((select v ->> 'videos_deleted' = '1' and v ->> 'connections_expired' = '1' from t where k = 'last'), 'then the video and the connection go');
select tests.ok((select status = 'Not Configured' and status_detail ~ 'Connect the channel again' and account_label is null and last_error is null and not config ? 'channel_id' from public.integrations where provider = 'youtube'), 'and the page can say why');
select tests.rows($$select tests.stored('video000009|thread9|fresh9|UCaaaaaaaa')$$, 0, 'no YouTube ID is left in any of these tables');
select tests.ok(private.purge_expired_youtube_data() = '{}', 'running it again does nothing');

-- ============================================================ 9. erasing takes the replies along
insert into public.content_sources (id, workspace_id, platform, source_type, external_content_id, title, url, account_name)
values ('50000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Video', 'video00000a', 'A', 'https://www.youtube.com/watch?v=video00000a', 'C'),
       ('50000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000001', 'Instagram', 'Instagram Reel', 'reel', 'R', 'https://www.instagram.com/reel/r', 'C');
insert into public.social_identities (id, workspace_id, platform, platform_user_id, username, display_name) values
  ('60000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 'YouTube', 'hashed:' || repeat('a', 64), 'a', 'a'), ('60000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000001', 'YouTube', 'hashed:' || repeat('b', 64), 'b', 'b');
insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, external_parent_id, comment_text, published_at)
select '10000000-0000-0000-0000-000000000001', x.src::uuid, x.who::uuid, x.kind::public.interaction_type, x.id, x.parent, 'x', now() from (values
  ('50000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-00000000000a', 'comment', 'TA', null),
  ('50000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-00000000000b', 'reply', 'TA.1', 'TA'),
  ('50000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-00000000000a', 'reply', 'TA.2', 'TA'),
  ('50000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-00000000000b', 'comment', 'TB', null),
  ('50000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-00000000000a', 'reply', 'TB.1', 'TB'),
  ('50000000-0000-0000-0000-00000000000b', '60000000-0000-0000-0000-00000000000b', 'reply', 'insta', 'TA')) as x(src, who, kind, id, parent);
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.throws($$select private.delete_replies_to('10000000-0000-0000-0000-000000000001', '{}')$$, '42501', 'helper is internal');
select tests.ok(public.erase_identity('60000000-0000-0000-0000-00000000000a') = '{"identities":1,"comments":3,"replies":1}', 'their comments and the replies to them');
select tests.as_postgres();
select tests.ok((select array_agg(external_comment_id order by external_comment_id collate "C") = '{TB,insta}' from public.comments), 'other comments and other platforms stay');

select * from tests.finish();
