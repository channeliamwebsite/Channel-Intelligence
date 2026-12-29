-- 0021: Facebook and Instagram. All data here is test data and is rolled back.

-- ============================================================ fixtures: two workspaces
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'owner.a@example.com',   now()),
  ('00000000-0000-0000-0000-00000000000d', 'admin.d@example.com',   now()),
  ('00000000-0000-0000-0000-00000000000e', 'analyst.n@example.com', now()),
  ('00000000-0000-0000-0000-00000000000f', 'owner.b@example.com',   now());
reset role;
insert into public.workspaces (id, name, slug) values ('10000000-0000-0000-0000-000000000001', 'One', 'one'), ('10000000-0000-0000-0000-000000000002', 'Two', 'two');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'admin'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'analyst'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000f', 'owner');
create temp table t (k text primary key, v jsonb) on commit drop;
grant all on t to public;
create function tests.w(n int) returns uuid language sql immutable as $$ select ('10000000-0000-0000-0000-00000000000' || n)::uuid $$;
create function tests.owner(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000000000' || case n when 1 then 'a' else 'f' end)::uuid $$;
create function tests.lease() returns uuid language sql as $$ select (v ->> 'lease')::uuid from t where k = 'run' $$;
create function tests.run() returns uuid language sql as $$ select (v ->> 'id')::uuid from t where k = 'run' $$;
create function tests.src(p text) returns uuid language sql security definer as $$ select id from public.content_sources where external_content_id = p and workspace_id = '10000000-0000-0000-0000-000000000001' $$;
create function tests.secrets() returns bigint language sql security definer as $$ select count(*) from vault.secrets $$;
create function tests.good(p jsonb default '{}') returns jsonb language sql as $$
  select '{"from":"2026-03-01","to":"2026-03-31","max_posts":2,"include_comments":true,"max_comments":5}'::jsonb || p $$;
create function tests.start(p jsonb, p_provider text default 'facebook') returns uuid language sql as $$ select public.start_meta_run(tests.w(1), p_provider, p) $$;
create function tests.hash(p text) returns text language sql immutable as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create function tests.connect(n int, p_provider text, p_page text, p_meta_user text) returns void language plpgsql as $$
begin
  perform public.begin_meta_login(tests.w(n), tests.owner(n), p_provider, tests.hash(p_page || p_provider || n));
  perform public.use_meta_state(tests.w(n), tests.owner(n), p_provider, tests.hash(p_page || p_provider || n));
  perform public.save_meta_login(tests.w(n), tests.owner(n), p_provider, 'person-token-' || n, p_meta_user, '{pages_show_list}', now() + interval '90 days');
  perform public.save_meta_connection(tests.w(n), tests.owner(n), p_provider,
    jsonb_build_object('page_id', p_page, 'page_name', 'Secret Page', 'instagram_id', '9' || p_page, 'username', 'secret_ig', 'webhooks', true), 'page-token-' || n);
end $$;
create function tests.post(p_id text, p_day text, p_account text default '100') returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'account_id', p_account, 'reel', false, 'text', E'Headline\nbody', 'url', 'https://www.facebook.com/' || p_id,
    'published_at', p_day, 'like_count', 4, 'comment_count', 9) $$;
create function tests.c(p_id text, p_author text, p_parent text default null) returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'author_id', p_author, 'parent_id', p_parent, 'text', 'text ' || p_id, 'published_at', '2026-03-05T10:00:00Z', 'like_count', 1) $$;
create function tests.store(p_post text, p jsonb) returns jsonb language sql as $$
  select public.upsert_meta_comments(tests.run(), tests.lease(), tests.src(p_post), p, '{"phase":"comments"}', 1) $$;
create function tests.ids() returns text language sql security definer as $$
  select coalesce(string_agg(external_comment_id, ',' order by external_comment_id), '') from public.comments where workspace_id = '10000000-0000-0000-0000-000000000001' $$;
create function tests.event(p_action text, p_id text, p_extra jsonb default '{}', p_hash text default null) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('hash', tests.hash(coalesce(p_hash, p_action || p_id)), 'provider', 'facebook', 'action', p_action, 'account_id', '100',
    'post_id', '100_1', 'comment_id', p_id, 'author_id', '777', 'text', 'live', 'published_at', now()) || p_extra) $$;
grant execute on all functions in schema tests to public;

-- ============================================================ 1. everything is off by default
select tests.ok((select bool_and(not collection_enabled and pilot_mode) from public.integrations), 'importing is off and the pilot is on everywhere');
select tests.as_user(tests.owner(1), 'aal2');
select tests.throws($$update public.integrations set collection_enabled = true$$, '42501', 'not even the owner can switch importing on');
select tests.throws($$select tests.start(tests.good())$$, '55000', 'no import while switched off');

-- ============================================================ 2. who
select tests.throws($$select public.authorize_meta_action(tests.w(1), 'youtube', 'connect')$$, '22023', 'only the two providers');
select tests.throws($$select public.authorize_meta_action(tests.w(1), 'facebook', 'nonsense')$$, '22023', 'only known actions');
select tests.throws($$select public.authorize_meta_action(tests.w(2), 'facebook', 'connect')$$, 'P0002', 'another workspace looks as if it did not exist');
select tests.ok(public.authorize_meta_action(tests.w(1), 'facebook', 'connect') = tests.owner(1), 'the owner may connect');
select tests.as_user(tests.owner(1), 'aal1');
select tests.throws($$select public.authorize_meta_action(tests.w(1), 'facebook', 'connect')$$, '42501', 'two-step verification is needed');
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');
select tests.throws($$select public.authorize_meta_action(tests.w(1), 'facebook', 'connect')$$, '42501', 'an admin cannot choose the account');
select tests.lives($$select public.authorize_meta_action(tests.w(1), 'facebook', 'test')$$, 'an admin can test');
select tests.throws($$select public.authorize_meta_action(tests.w(1), 'facebook', 'sync')$$, '42501', 'an admin cannot import in the pilot');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.authorize_meta_action(tests.w(1), 'facebook', 'test')$$, '42501', 'an analyst cannot test');
select tests.throws($$select public.disconnect_meta(tests.w(1), 'facebook')$$, '42501', 'an analyst cannot disconnect');
select tests.as_anon();
select tests.throws($$select public.authorize_meta_action(tests.w(1), 'facebook', 'connect')$$, '42501', 'visitors cannot call it');

-- ============================================================ 3. server functions and tables are closed to members
select tests.as_user(tests.owner(1), 'aal2');
select tests.throws($$select public.get_meta_connection(tests.w(1), 'facebook')$$, '42501', 'no member can read a token');
select tests.throws($$select public.get_meta_login(tests.w(1), tests.owner(1), 'facebook')$$, '42501', 'nor the sign-in token');
select tests.throws($$select public.process_meta_events('[]')$$, '42501', 'nor send events');
select tests.throws($$select public.forget_meta_user('1')$$, '42501', 'nor act as Meta');
select tests.throws($$select public.save_meta_connection(tests.w(1), tests.owner(1), 'facebook', '{}', 'x')$$, '42501', 'nor save a connection');
select tests.throws($$select * from private.meta_logins$$, '42501', 'sign-ins are private');
select tests.throws($$select private.purge_expired_meta_data()$$, '42501', 'the nightly job is private');
select tests.as_service();
select tests.throws($$select * from private.integration_secrets$$, '42501', 'server functions reach tokens only through a function');

-- ============================================================ 4. sign-in
select public.begin_meta_login(tests.w(1), tests.owner(1), 'facebook', tests.hash('s1'));
select tests.throws($$select public.use_meta_state(tests.w(1), tests.owner(1), 'facebook', tests.hash('wrong'))$$, '22023', 'unknown state');
select tests.throws($$select public.use_meta_state(tests.w(1), tests.owner(1), 'instagram', tests.hash('s1'))$$, '22023', 'state of the other provider');
select tests.throws($$select public.use_meta_state(tests.w(2), tests.owner(1), 'facebook', tests.hash('s1'))$$, '22023', 'state of another workspace');
select tests.throws($$select public.use_meta_state(tests.w(1), '00000000-0000-0000-0000-00000000000d', 'facebook', tests.hash('s1'))$$, '22023', 'state of another member');
select tests.throws($$select public.save_meta_login(tests.w(1), tests.owner(1), 'facebook', 'x', '1', '{}', null)$$, '55000', 'nothing is saved before the state was checked');
select tests.lives($$select public.use_meta_state(tests.w(1), tests.owner(1), 'facebook', tests.hash('s1'))$$, 'the right state works');
select tests.throws($$select public.use_meta_state(tests.w(1), tests.owner(1), 'facebook', tests.hash('s1'))$$, '22023', 'but only once');
select public.begin_meta_login(tests.w(1), tests.owner(1), 'facebook', tests.hash('s2'));
select tests.as_postgres();
update private.meta_logins set expires_at = now() - interval '1 second';
select tests.as_service();
select tests.throws($$select public.use_meta_state(tests.w(1), tests.owner(1), 'facebook', tests.hash('s2'))$$, '22023', 'an old state is refused');
select public.begin_meta_login(tests.w(1), tests.owner(1), 'facebook', tests.hash('n' || n)) from generate_series(1, 8) n;
select tests.throws($$select public.begin_meta_login(tests.w(1), tests.owner(1), 'facebook', tests.hash('n9'))$$, '55000', 'at most 10 sign-ins an hour');
select tests.as_postgres();
delete from private.meta_logins;

-- ============================================================ 5. connection and token
select tests.as_service();
select public.begin_meta_login(tests.w(1), tests.owner(1), 'facebook', tests.hash('s3'));
select public.use_meta_state(tests.w(1), tests.owner(1), 'facebook', tests.hash('s3'));
select public.save_meta_login(tests.w(1), tests.owner(1), 'facebook', 'person-token', '555', '{a,b}', now() + interval '90 days');
select tests.ok(public.get_meta_login(tests.w(1), tests.owner(1), 'facebook') = 'person-token', 'the token of the sign-in is readable by the server');
select tests.throws($$select public.get_meta_login(tests.w(1), '00000000-0000-0000-0000-00000000000d', 'facebook')$$, '55000', 'only for the member who signed in');
select tests.throws($$select public.save_meta_connection(tests.w(1), tests.owner(1), 'facebook', '{"page_id":"../me"}', 'x')$$, '22023', 'the Page ID must be a number');
select tests.throws($$select public.save_meta_connection(tests.w(1), tests.owner(1), 'instagram', '{"page_id":"1"}', 'x')$$, '22023', 'Instagram needs an account');
select public.save_meta_connection(tests.w(1), tests.owner(1), 'facebook', '{"page_id":"100","page_name":"Secret Page","webhooks":true}', 'page-token-1');
select tests.ok(public.get_meta_connection(tests.w(1), 'facebook') = '{"token":"page-token-1","page_id":"100","instagram_id":null,"shared":false}', 'the Page token is kept');
select tests.ok(tests.secrets() = 1, 'and the person''s own token is deleted');
select tests.throws($$select public.get_meta_login(tests.w(1), tests.owner(1), 'facebook')$$, '55000', 'the sign-in is used up');
select tests.connect(1, 'facebook', '100', '555');
select tests.ok(tests.secrets() = 1, 'reconnecting replaces the token, and the old one is deleted');
select tests.connect(1, 'instagram', '100', '555');
select tests.connect(2, 'facebook', '200', '666');
select tests.ok((public.get_meta_connection(tests.w(1), 'facebook') ->> 'shared')::boolean and not (public.get_meta_connection(tests.w(2), 'facebook') ->> 'shared')::boolean, 'a Page used for both platforms is recognised');
select tests.ok(public.get_meta_connection(tests.w(2), 'instagram') is null, 'no connection, no token');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.ok((select count(*) = 6 or count(*) > 0 from public.integrations) and (select not bool_or(to_jsonb(i)::text ~ 'token-\d') from public.integrations i), 'no token in what members read');
select tests.rows($$select count(*) from public.integrations where workspace_id = tests.w(2)$$, 0, 'members see only their own workspace');
select tests.as_postgres();
select tests.rows($$select count(*) from audit.audit_log a where to_jsonb(a)::text ~ '(token-\d|Secret Page|secret_ig)'$$, 0, 'no token, Page name or account name in the change log');
select tests.throws($$update public.integrations set config = '{"access_token":"x"}' where provider = 'facebook'$$, '23514', 'a token cannot be put in the settings');

-- ============================================================ 6. starting an import
update public.integrations set collection_enabled = true where workspace_id = tests.w(1) and provider in ('facebook', 'instagram');
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');
select tests.throws($$select tests.start(tests.good())$$, '42501', 'pilot: not an admin');
select tests.as_user(tests.owner(1), 'aal2');
select tests.throws($$select tests.start('{}')$$, '22023', 'no dates');
select tests.throws($$select tests.start(tests.good('{"to":"2026-04-01"}'))$$, '22023', '32 days');
select tests.throws($$select tests.start(tests.good('{"to":"2026-02-01"}'))$$, '22023', 'dates the wrong way round');
select tests.throws($$select tests.start(tests.good() - 'max_posts')$$, '22023', 'no number of posts');
select tests.throws($$select tests.start(tests.good('{"max_posts":3}'))$$, '22023', 'three posts');
select tests.throws($$select tests.start(tests.good('{"max_posts":0}'))$$, '22023', 'no posts');
select tests.throws($$select tests.start(tests.good('{"max_comments":101}'))$$, '22023', '101 comments');
select tests.throws($$select tests.start(tests.good() - 'max_comments')$$, '22023', 'no comment limit');
select tests.throws($$select tests.start(tests.good('{"full_refresh":true}'))$$, '22023', 're-reading everything');
select tests.throws($$select tests.start(tests.good('{"item_ids":["1"]}'))$$, '22023', 'unknown setting');
select tests.throws($$select public.start_ingestion_run(tests.w(1), 'facebook_sync', '{}')$$, null, 'the YouTube start does not accept it');
insert into t select 'id', to_jsonb(tests.start(tests.good()));
select tests.throws($$select tests.start(tests.good())$$, '55000', 'one import at a time');
select tests.lives($$select tests.start(tests.good(), 'instagram')$$, 'the other platform is separate');
select tests.throws($$select public.resume_ingestion_run((select (v #>> '{}')::uuid from t where k = 'id'))$$, null, 'the YouTube resume does not accept it');
select tests.as_service();
select tests.throws($$select tests.connect(1, 'facebook', '100', '555')$$, '55000', 'the account cannot change during an import');
select tests.ok(public.claim_meta_run((select (v #>> '{}')::uuid from t where k = 'id'), 'instagram') is null, 'a job is claimed only for its own platform');
insert into t select 'run', public.claim_meta_run((select (v #>> '{}')::uuid from t where k = 'id'), 'facebook');
select tests.ok((select v ->> 'kind' = 'facebook_sync' and v::text !~ 'token-' from t where k = 'run'), 'the job holds no token');

-- ============================================================ 7. posts
insert into t select 'posts', public.upsert_meta_posts(tests.run(), tests.lease(), jsonb_build_array(
  tests.post('100_1', '2026-03-10T10:00:00Z'), tests.post('100_1', '2026-03-10T10:00:00Z'), tests.post('200_9', '2026-03-12T10:00:00Z', '200'), tests.post('100_4', '2026-04-01T00:00:00Z'),
  tests.post('100_0', '2026-02-28T23:59:59Z'), tests.post('bad id', '2026-03-10T10:00:00Z'), tests.post('100_2', '2026-03-09T10:00:00Z') || '{"like_count":null,"comment_count":null,"url":"https://evil.example/x"}',
  tests.post('100_3', '2026-03-08T10:00:00Z')), '{"phase":"comments"}', 1);
select tests.ok((select v = '{"stored":2,"limit_reached":true}' from t where k = 'posts'), 'the newest two of this Page and these dates');
select tests.as_postgres();
select tests.ok((select string_agg(external_content_id, ',' order by external_content_id) = '100_1,100_2' and bool_and(from_meta and source_type = 'Facebook Post' and title = 'Headline' and not from_youtube) from public.content_sources), 'stored once each, in the existing table');
select tests.ok((select like_count is null and comment_count is null and url = 'https://www.facebook.com/100_2' from public.content_sources where external_content_id = '100_2'), 'a hidden figure is unknown, not 0, and a foreign link is not stored');

-- ============================================================ 8. comments and replies
select tests.as_service();
select tests.throws($$select tests.store('100_1', '[]')$$, '22023', 'a post must be opened first');
insert into t select 'next', public.next_comment_source(tests.run(), tests.lease());
select tests.ok((select v ->> 'video_id' = '100_1' from t where k = 'next'), 'the newest post comes first');
select tests.throws($$select public.upsert_meta_comments(tests.run(), gen_random_uuid(), tests.src('100_1'), '[]', '{}', 1)$$, null, 'only the worker that holds the job may write');
insert into t select 'c1', tests.store('100_1', jsonb_build_array(tests.c('r2', '901', 'r1'), tests.c('r1', '902', 'k1'), tests.c('k1', '901'), tests.c('orphan', '903', 'missing')));
select tests.ok((select v = '{"fetched":3,"inserted":3,"limit_reached":false,"cut":false}' from t where k = 'c1'), 'replies are stored with their comment, in any order, and orphans are not');
insert into t select 'c2', tests.store('100_1', jsonb_build_array(tests.c('k1', '901'), tests.c('r1', '902', 'k1')));
select tests.ok((select (v ->> 'inserted')::int = 0 from t where k = 'c2') and tests.ids() = 'k1,r1,r2', 'the same page twice stores nothing twice');
insert into t select 'c3', tests.store('100_1', jsonb_build_array(tests.c('k2', null), tests.c('k3', '904'), tests.c('k4', '905')));
select tests.ok((select (v ->> 'limit_reached')::boolean and (v ->> 'cut')::boolean from t where k = 'c3') and tests.ids() = 'k1,k2,k3,r1,r2', 'the comment limit is exact');
select tests.as_postgres();
select tests.ok((select bool_and(platform_user_id ~ '^hashed:[0-9a-f]+$' and username ~ '^Facebook commenter ' and display_name = username and avatar_url is null and public_profile_url is null and bio_snippet is null) from public.social_identities), 'commenters are codes without name, picture or link');
select tests.rows($$select count(*) from public.social_identities where to_jsonb(social_identities)::text ~ '90[1-5]\M' and platform_user_id !~ '90'$$, 0, 'no account ID is stored');
select tests.ok((select count(*) = 4 from public.social_identities), 'one code per account, and one for the unknown author');
select tests.ok((select p.external_comment_id = 'k1' and r.interaction_type = 'reply' from public.comments r join public.comments p on p.id = r.parent_comment_id where r.external_comment_id = 'r1'), 'a reply points to its comment');
select tests.ok((select bool_and(processing_status = 'Pending Classification' and category is null) from public.comments), 'nothing is classified');
select tests.rows($$select count(*) from audit.audit_log a where to_jsonb(a)::text ~ '(text k1|Headline|100_1)'$$, 0, 'imported content is not copied to the change log');

-- ============================================================ 9. no profiles, no leads, no AI
insert into public.person_profiles (workspace_id, full_name) values (tests.w(1), 'Test Person');
select tests.as_user(tests.owner(1), 'aal2');
select tests.throws($$select public.link_social_identity((select id from public.social_identities limit 1), (select id from public.person_profiles limit 1), 'Manually linked')$$, '55000', 'a commenter cannot be linked to a person');
select tests.ok((select (public.ingestion_overview(tests.w(1)) ->> 'comments')::int = 0 and (public.ingestion_overview(tests.w(1)) ->> 'pending')::int = 0), 'not counted as YouTube, and not waiting for AI');
select tests.ok((select public.meta_overview(tests.w(1)) -> 'facebook' = '{"posts":2,"failed_posts":0,"comments":5,"replies":2,"needs_refresh":0}'), 'counted for Facebook');
select tests.as_user(tests.owner(2), 'aal2');
select tests.ok((select (public.meta_overview(tests.w(1)) -> 'facebook' ->> 'comments')::int = 0), 'another workspace sees nothing');
select tests.rows($$select count(*) from public.comments$$, 0, 'not even directly');

-- ============================================================ 10. the end of a job, errors, switching off
select tests.as_service();
select public.finish_comment_source(tests.run(), tests.lease(), tests.src('100_1'), 'limited', null, null, 0);
select public.finish_meta_run(tests.run(), tests.lease(), 'token_expired', 'Reconnect', 1);
select tests.as_postgres();
select tests.ok((select status = 'Token Expired' and last_error = 'Reconnect' and quota_units_used > 0 from public.integrations where workspace_id = tests.w(1) and provider = 'facebook'), 'an expired token shows on the card, and requests are counted');
select tests.ok((select status <> 'Token Expired' from public.integrations where workspace_id = tests.w(1) and provider = 'youtube'), 'YouTube is not affected');
select tests.as_user(tests.owner(1), 'aal2');
select tests.throws($$select tests.start(tests.good())$$, '55000', 'reconnect before the next import');
select tests.as_service();
select public.record_meta_check(tests.w(1), 'facebook', null, null, 'Secret Page', 2);
select tests.as_user(tests.owner(1), 'aal2');
select tests.lives($$select public.resume_meta_run(tests.run())$$, 'a stopped import can go on');
select tests.as_postgres();
update public.integrations set collection_enabled = false where workspace_id = tests.w(1) and provider = 'facebook';
select tests.as_service();
select tests.ok(public.claim_meta_run(tests.run(), 'facebook') is null, 'switching off stops a waiting import');
select tests.as_postgres();
select tests.ok((select status = 'failed' and outcome_code = 'switched_off' from public.ingestion_runs where id = tests.run()), 'and says why');

-- ============================================================ 11. webhooks
select tests.as_service();
select tests.ok(public.process_meta_events(tests.event('add', '100_801')) = '{"stored":0,"removed":0}', 'switched off: nothing is added');
select tests.as_postgres();
update public.integrations set collection_enabled = true where workspace_id = tests.w(1) and provider = 'facebook';
select tests.as_service();
select tests.ok(public.process_meta_events(tests.event('add', '100_802')) ->> 'stored' = '0', 'pilot: nothing is added');
select tests.as_postgres();
update public.integrations set pilot_mode = false where workspace_id = tests.w(1) and provider = 'facebook';
select tests.as_service();
select tests.ok(public.process_meta_events(tests.event('add', '100_803')) ->> 'stored' = '1', 'after the pilot, a comment on a stored post is added');
select tests.ok(public.process_meta_events(tests.event('add', '100_803')) ->> 'stored' = '0', 'the same event again does nothing');
select tests.ok(public.process_meta_events(tests.event('add', '100_804', '{"post_id":"100_77"}')) ->> 'stored' = '0', 'a post nobody chose is ignored');
select tests.ok(public.process_meta_events(tests.event('add', '100_805', '{"account_id":"999"}')) ->> 'stored' = '0', 'another account is ignored');
select tests.ok(public.process_meta_events(tests.event('add', 'k1', '{"author_id":"901","text":"edited"}')) ->> 'stored' = '1', 'an edit updates the comment');
select tests.as_postgres();
select tests.ok((select comment_text = 'edited' and like_count = 1 from public.comments where external_comment_id = 'k1'), 'its likes stay');
select tests.as_service();
select tests.ok(public.process_meta_events(tests.event('remove', 'k1')) = '{"stored":0,"removed":3}', 'a deleted comment goes with all its replies');
select tests.ok(public.process_meta_events(tests.event('add', 'k1', '{}', 'late')) ->> 'stored' = '0', 'and a late event does not bring it back');
select tests.as_postgres();
update public.integrations set collection_enabled = false, pilot_mode = true where workspace_id = tests.w(1) and provider = 'facebook';
select tests.as_service();
select tests.ok(public.process_meta_events(tests.event('remove', '100_803')) ->> 'removed' = '1', 'deletions work while switched off');
select tests.as_postgres();
select tests.ok(tests.ids() = 'k2,k3' and (select count(*) = 2 from public.social_identities), 'commenters without comments are gone too');
select tests.rows($$select count(*) from private.meta_events e where to_jsonb(e)::text ~ '(k1|100_|live)'$$, 0, 'the event list holds only hashes');

-- ============================================================ 12. erasing a commenter
update public.integrations set collection_enabled = true where workspace_id = tests.w(1) and provider = 'facebook';
select private.begin_workflow('ingestion');
select private.store_meta_comments(tests.w(1), 'Facebook', tests.src('100_1'), jsonb_build_array(tests.c('e1', '950'), tests.c('e2', '951', 'e1'), tests.c('e4', '952', 'e2')), false);
select private.end_workflow();
insert into t select 'erase', to_jsonb(social_identity_id) from public.comments where external_comment_id = 'e1';
select tests.as_user(tests.owner(1), 'aal2');
select tests.lives($$select public.erase_identity((select (v #>> '{}')::uuid from t where k = 'erase'))$$, 'an owner erases a commenter');
select tests.as_postgres();
select tests.ok(tests.ids() = 'k2,k3', 'with the replies to their comments, and the replies to those');
select private.begin_workflow('ingestion');
select tests.ok((private.store_meta_comments(tests.w(1), 'Facebook', tests.src('100_1'), jsonb_build_array(tests.c('e1', '950'), tests.c('e2', '951', 'e1'), tests.c('e3', '950')), false))[1] = 0, 'and no later import or event brings them back');
select private.end_workflow();

-- ============================================================ 13. nightly deletion
select tests.ok(private.purge_expired_meta_data() -> tests.w(1)::text = '{"comments":0,"identities":2,"jobs_cleared":0,"posts_deleted":0,"posts_cleared":0}' and tests.ids() = 'k2,k3', 'fresh data stays; codes left without a comment by the erasure go');
select tests.ok(private.purge_expired_meta_data() = '{}', 'then there is nothing to do');
update public.comments set last_seen_at = now() - interval '29 days' where external_comment_id = 'k2';
update public.comments set removed_from_source_at = now() where external_comment_id = 'k3';
update public.content_sources set metadata_synced_at = now() - interval '29 days' where external_content_id = '100_2';
update public.ingestion_runs set finished_at = now() - interval '29 days' where kind = 'facebook_sync';
insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name, metadata_synced_at)
  values (tests.w(1), 'Instagram', 'Instagram Post', 'Typed in', 'https://www.instagram.com/p/x', '555', 'me', now() - interval '29 days');
insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
  values (tests.w(1), 'YouTube', 'YouTube Video', 'Video', 'https://www.youtube.com/watch?v=x', 'x', 'c');
insert into t select 'purge', private.purge_expired_meta_data();
select tests.ok((select v -> tests.w(1)::text = '{"comments":2,"identities":2,"jobs_cleared":1,"posts_deleted":1,"posts_cleared":1}' from t where k = 'purge'), 'old and removed data is deleted, and counted');
select tests.ok((select string_agg(title, ',' order by title) = 'Headline,Instagram post,Video' from public.content_sources), 'a row that a member typed in stays without details, and YouTube is untouched');
select tests.ok((select not params ? 'item_ids' and params ? 'expired' from public.ingestion_runs where id = tests.run()), 'the list of posts leaves the job');
select tests.as_user(tests.owner(1), 'aal2');
select tests.throws($$select public.resume_meta_run(tests.run())$$, '55000', 'and it cannot be resumed');
select tests.as_postgres();
update public.integrations set token_expires_at = now() - interval '1 day' where workspace_id = tests.w(1) and provider = 'facebook';
insert into private.meta_events values (tests.hash('old'), now() - interval '4 days');
select private.purge_expired_meta_data();
select tests.ok((select status = 'Token Expired' from public.integrations where workspace_id = tests.w(1) and provider = 'facebook'), 'an access that ran out is shown');
select tests.rows($$select count(*) from private.meta_events where received_at < now() - interval '3 days'$$, 0, 'old event hashes are deleted');
select tests.ok((select count(*) = 1 from cron.job where jobname = 'meta-data-expiry' and schedule = '35 20 * * *'), 'it runs every night');

-- ============================================================ 14. disconnecting and Meta's deletion requests
select private.begin_workflow('ingestion');
select private.store_meta_comments(tests.w(1), 'Facebook', tests.src('100_1'), jsonb_build_array(tests.c('z1', '960')), false);
select private.end_workflow();
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');
select public.disconnect_meta(tests.w(1), 'facebook');
select tests.as_postgres();
select tests.ok((select status = 'Not Configured' and config = '{}' and account_label is null from public.integrations where workspace_id = tests.w(1) and provider = 'facebook') and tests.secrets() = 2 and tests.ids() = 'z1', 'disconnecting deletes the token and keeps the data');
select tests.as_service();
select tests.connect(1, 'facebook', '100', '555');
select tests.as_postgres();
update public.content_sources set integration_id = (select id from public.integrations where workspace_id = tests.w(1) and provider = 'facebook') where external_content_id = '100_1';
select tests.as_user(tests.owner(1), 'aal2');
select public.disconnect_meta(tests.w(1), 'facebook', true);
select tests.as_postgres();
select tests.ok(tests.ids() = '' and tests.src('100_1') is null and tests.src('x') is not null, 'or deletes the data too, but nothing of YouTube');
select tests.as_service();
select tests.connect(1, 'facebook', '100', '555');
select tests.ok(public.forget_meta_user('12345') = 0, 'an unknown person changes nothing');
select tests.ok(public.forget_meta_user('555') = 2, 'a deletion request removes every connection of that person');
select tests.as_postgres();
select tests.ok(tests.secrets() = 1 and (select status = 'Connected' from public.integrations where workspace_id = tests.w(2) and provider = 'facebook'), 'and nobody else''s');
select tests.as_service();
select tests.connect(1, 'facebook', '100', '555');
select tests.as_postgres();
insert into public.content_sources (workspace_id, integration_id, platform, source_type, title, url, external_content_id, account_name, from_meta)
  select workspace_id, id, 'Facebook', 'Facebook Post', 'Old', 'https://www.facebook.com/100_9', '100_9', 'x', true from public.integrations where workspace_id = tests.w(1) and provider = 'facebook';
select private.after_restore(jsonb_build_object('format', 'channeliam-erasure-list-1', 'workspace_id', tests.w(1), 'accounts', '[]'::jsonb, 'profiles', '[]'::jsonb));
select tests.ok(tests.secrets() = 0 and tests.src('100_9') is null and tests.src('x') is not null, 'after a restore no old token and no old Meta data is left');
select tests.as_service();
select tests.connect(2, 'facebook', '200', '666');
select tests.as_postgres();
delete from public.workspaces where id = tests.w(2);
select tests.ok(tests.secrets() = 0, 'deleting a workspace deletes its token');
select tests.rows($$select count(*) from public.ingestion_runs where status in ('queued', 'running')$$, 0, 'and no import is left running');
select * from tests.finish();
