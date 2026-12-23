-- =============================================================================
-- 0016 · YouTube data deletion, lasting erasure, fast comment view
--
-- 1. API data that a sync has not confirmed for 28 days is deleted (YouTube allows
--    30). private.purge_expired_youtube_data() does it; 0017 schedules it.
-- 2. An erased person is not imported again. Only a one-way hash of the account is kept.
-- 3. A commenter without a person profile can be erased: erase_identity().
-- 4. v_comments no longer compares every comment with every other one.
--
-- Functions replaced here keep their signatures and grants. Compared with 0012 and
-- 0015, only the parts named in the comments change.
-- Reverse script: supabase/rollback/0016_down.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Erased accounts
-- -----------------------------------------------------------------------------
create table private.erased_identities (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  platform     public.platform not null,
  id_hash      text not null check (length(id_hash) = 64),
  erased_at    timestamptz not null default now(),
  primary key (workspace_id, platform, id_hash)
);
alter table private.erased_identities enable row level security;   -- no policies: only definer code touches it
revoke all on private.erased_identities from public, anon, authenticated, service_role;
comment on table private.erased_identities is
  'Accounts that must not be imported again. Holds a hash, never the account id or name.';

create or replace function private.identity_hash(p_workspace uuid, p_platform public.platform, p_user_id text)
returns text
language sql stable
set search_path = ''
as $$ select encode(sha256(convert_to(p_workspace::text || '/' || p_platform::text || '/' || p_user_id, 'UTF8')), 'hex') $$;

-- Deleting authors and importing them must not overlap: an import that has already
-- checked the erased list could otherwise store the person again a moment later.
create or replace function private.lock_authors(p_workspace uuid, p_shared boolean default false)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_shared then
    perform pg_advisory_xact_lock_shared(hashtextextended('authors:' || p_workspace::text, 0));
  else
    perform pg_advisory_xact_lock(hashtextextended('authors:' || p_workspace::text, 0));
  end if;
end;
$$;

-- As 0012, plus: the lock, and remembering the erased accounts.
create or replace function public.erase_person(p_profile uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p          public.person_profiles%rowtype;
  v_identities uuid[];
  v_counts     jsonb;
  v_records    uuid[];
begin
  select * into v_p from public.person_profiles where id = p_profile for update;
  perform private.assert_member(v_p.workspace_id, 'Profile');
  if not private.is_admin(v_p.workspace_id) then
    raise exception 'Only owners and admins can erase a person' using errcode = 'insufficient_privilege',
      hint = 'Owners and admins need a two-step-verified session.';
  end if;

  perform private.begin_workflow('erase_person');
  perform private.lock_authors(v_p.workspace_id);
  select coalesce(array_agg(i.id), '{}') into v_identities from public.social_identities i
  where i.workspace_id = v_p.workspace_id and i.person_profile_id = v_p.id;

  -- Collect every record id first so past audit entries can be scrubbed of personal data.
  select array_agg(x) into v_records from (
    select v_p.id as x
    union all select unnest(v_identities)
    union all select e.id from public.profile_evidence e where e.workspace_id = v_p.workspace_id and e.person_profile_id = v_p.id
    union all select l.id from public.qualified_leads l where l.workspace_id = v_p.workspace_id and l.person_profile_id = v_p.id
    union all select j.id from public.research_jobs j where j.workspace_id = v_p.workspace_id and j.person_profile_id = v_p.id
    union all select c.id from public.company_leadership_evidence c where c.workspace_id = v_p.workspace_id and c.person_profile_id = v_p.id
  ) s;

  insert into private.erased_identities (workspace_id, platform, id_hash)
  select i.workspace_id, i.platform, private.identity_hash(i.workspace_id, i.platform, i.platform_user_id)
  from public.social_identities i where i.workspace_id = v_p.workspace_id and i.id = any (v_identities)
  on conflict do nothing;

  v_counts := jsonb_build_object(
    'identities', cardinality(v_identities),
    'comments', (select count(*) from public.comments c where c.workspace_id = v_p.workspace_id and c.social_identity_id = any (v_identities)),
    'evidence', (select count(*) from public.profile_evidence e where e.workspace_id = v_p.workspace_id and e.person_profile_id = v_p.id),
    'leads', (select count(*) from public.qualified_leads l where l.workspace_id = v_p.workspace_id and l.person_profile_id = v_p.id));

  delete from public.qualified_leads where workspace_id = v_p.workspace_id and person_profile_id = v_p.id;
  delete from public.company_leadership_evidence where workspace_id = v_p.workspace_id and person_profile_id = v_p.id;
  delete from public.comments where workspace_id = v_p.workspace_id and social_identity_id = any (v_identities);
  delete from public.social_identities where workspace_id = v_p.workspace_id and id = any (v_identities);
  delete from public.person_profiles where id = v_p.id;   -- cascades: evidence, notes, jobs, events, analyses

  update audit.audit_log set old_data = null, new_data = null
  where workspace_id = v_p.workspace_id and record_id = any (v_records);
  insert into audit.audit_log (workspace_id, actor_id, actor_kind, table_name, record_id, action, new_data)
  values (v_p.workspace_id, (select auth.uid()), 'user', 'person_profiles', v_p.id, 'erase_person', v_counts);
  perform private.end_workflow();
  return v_counts;
end;
$$;

-- For a commenter who is not linked to a person profile (every imported commenter at first).
create or replace function public.erase_identity(p_identity uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i      public.social_identities%rowtype;
  v_counts jsonb;
begin
  select * into v_i from public.social_identities where id = p_identity;
  perform private.assert_member(v_i.workspace_id, 'Commenter');
  if not private.is_admin(v_i.workspace_id) then
    raise exception 'Only owners and admins can erase a person' using errcode = 'insufficient_privilege',
      hint = 'Owners and admins need a two-step-verified session.';
  end if;
  perform private.begin_workflow('erase_person');
  perform private.lock_authors(v_i.workspace_id);
  select * into v_i from public.social_identities where id = p_identity for update;
  if v_i.id is null then
    raise exception 'Commenter not found' using errcode = 'no_data_found';
  end if;
  if v_i.person_profile_id is not null then
    raise exception 'This commenter is linked to a person profile. Erase the profile instead' using errcode = 'object_not_in_prerequisite_state';
  end if;

  insert into private.erased_identities (workspace_id, platform, id_hash)
  values (v_i.workspace_id, v_i.platform, private.identity_hash(v_i.workspace_id, v_i.platform, v_i.platform_user_id))
  on conflict do nothing;
  v_counts := jsonb_build_object('identities', 1, 'comments',
    (select count(*) from public.comments c where c.workspace_id = v_i.workspace_id and c.social_identity_id = v_i.id));
  delete from public.comments where workspace_id = v_i.workspace_id and social_identity_id = v_i.id;
  delete from public.social_identities where id = v_i.id;

  update audit.audit_log set old_data = null, new_data = null
  where workspace_id = v_i.workspace_id and record_id = v_i.id;
  insert into audit.audit_log (workspace_id, actor_id, actor_kind, table_name, record_id, action, new_data)
  values (v_i.workspace_id, (select auth.uid()), 'user', 'social_identities', v_i.id, 'erase_person', v_counts);
  perform private.end_workflow();
  return v_counts;
end;
$$;
revoke all on function public.erase_identity(uuid) from public, anon, service_role;
grant execute on function public.erase_identity(uuid) to authenticated;

-- As 0015, plus: comments of erased accounts are dropped first.
create or replace function public.upsert_youtube_comments(
  p_run uuid, p_lease uuid, p_source uuid, p_comments jsonb, p_cursor jsonb, p_units integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run      public.ingestion_runs;
  v_pass     text;
  v_n        integer;
  v_new      integer;
  v_fetched  integer := 0;
  v_inserted integer := 0;
  v_comments jsonb;
begin
  perform private.begin_workflow('ingestion');
  v_run := private.touch_run(p_run, p_lease, p_cursor, p_units);
  if not exists (select 1 from public.content_sources s
                 where s.id = p_source and s.workspace_id = v_run.workspace_id and s.last_ingestion_run_id = p_run) then
    raise exception 'This video is not part of the job' using errcode = 'invalid_parameter_value';
  end if;

  -- Erased people stay erased: their comments are dropped here, before anything is stored.
  perform private.lock_authors(v_run.workspace_id, true);
  select coalesce(jsonb_agg(e.c), '[]'::jsonb) into v_comments
  from jsonb_array_elements(p_comments) as e(c)
  where not exists (
    select 1 from private.erased_identities x
    where x.workspace_id = v_run.workspace_id and x.platform = 'YouTube'
      and x.id_hash = private.identity_hash(v_run.workspace_id, 'YouTube', coalesce(e.c ->> 'author_channel_id', 'unknown:' || (e.c ->> 'id'))));

  insert into public.social_identities as i (
    workspace_id, platform, platform_user_id, username, display_name, public_profile_url, avatar_url, is_placeholder)
  select distinct on (k.author_key)
    v_run.workspace_id, 'YouTube', k.author_key, left(coalesce(nullif(btrim(c.author_name), ''), 'unknown'), 200),
    left(coalesce(nullif(btrim(c.author_name), ''), 'Unknown author'), 300),
    case when c.author_channel_id is not null then 'https://www.youtube.com/channel/' || c.author_channel_id end,
    case when c.author_avatar_url ~* '^https://' then left(c.author_avatar_url, 2048) end, c.author_channel_id is null
  from jsonb_to_recordset(v_comments) as c(id text, author_name text, author_channel_id text, author_avatar_url text)
  cross join lateral (select coalesce(c.author_channel_id, 'unknown:' || c.id) as author_key) k
  order by k.author_key
  on conflict (workspace_id, platform, platform_user_id) do update
  set username = excluded.username, display_name = excluded.display_name, avatar_url = excluded.avatar_url
  where (i.username, i.display_name, i.avatar_url) is distinct from (excluded.username, excluded.display_name, excluded.avatar_url)
    and not excluded.is_placeholder;

  -- Top-level comments first, so replies in the same page find their parent.
  foreach v_pass in array array['comment', 'reply'] loop
    with incoming as (
      select distinct on (c.id) c.*
      from jsonb_to_recordset(v_comments) as c(id text, parent_id text, author_channel_id text, text text,
        published_at timestamptz, updated_at timestamptz, like_count integer, reply_count integer)
      where (c.parent_id is null) = (v_pass = 'comment')
    ), written as (
      insert into public.comments as t (
        workspace_id, content_source_id, social_identity_id, parent_comment_id, interaction_type, external_comment_id,
        external_parent_id, comment_text, like_count, reply_count, published_at, source_updated_at, last_seen_at)
      select v_run.workspace_id, p_source, i.id, p.id, v_pass::public.interaction_type, c.id, c.parent_id, coalesce(c.text, ''),
             greatest(coalesce(c.like_count, 0), 0), c.reply_count, c.published_at, c.updated_at, now()
      from incoming c
      join public.social_identities i on i.workspace_id = v_run.workspace_id and i.platform = 'YouTube'
        and i.platform_user_id = coalesce(c.author_channel_id, 'unknown:' || c.id)
      left join public.comments p on p.workspace_id = v_run.workspace_id and p.content_source_id = p_source
        and p.external_comment_id = c.parent_id
      on conflict (workspace_id, content_source_id, external_comment_id) do update
      set comment_text = excluded.comment_text, like_count = excluded.like_count,
          reply_count = coalesce(excluded.reply_count, t.reply_count), source_updated_at = excluded.source_updated_at,
          parent_comment_id = coalesce(excluded.parent_comment_id, t.parent_comment_id),
          last_seen_at = now(), removed_from_source_at = null
      returning (xmax = 0) as is_new
    )
    select count(*), count(*) filter (where is_new) into v_n, v_new from written;
    v_fetched := v_fetched + v_n;
    v_inserted := v_inserted + v_new;
  end loop;

  update public.ingestion_runs
  set items_fetched = items_fetched + v_fetched, items_inserted = items_inserted + v_inserted where id = p_run;
  perform private.end_workflow();
  return jsonb_build_object('fetched', v_fetched, 'inserted', v_inserted);
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Refresh in time, delete what was not refreshed
-- -----------------------------------------------------------------------------
-- As 0015, plus: comments of a video that is gone, or whose comments are closed, are
-- marked as removed, so they are not sent to AI and are deleted on schedule.
create or replace function public.finish_comment_source(
  p_run uuid, p_lease uuid, p_source uuid, p_status text, p_error text, p_pass_started timestamptz, p_units integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ingestion_runs;
begin
  if p_status is null or p_status not in ('complete', 'comments_disabled', 'unavailable', 'failed') then
    raise exception 'Invalid status' using errcode = 'invalid_parameter_value';
  end if;
  perform private.begin_workflow('ingestion');
  v_run := private.touch_run(p_run, p_lease, '{"phase": "comments"}'::jsonb, p_units);
  update public.content_sources
  set ingestion_status = p_status, ingestion_error = left(p_error, 1000), ingestion_checked_at = now(),
      comment_count_at_sync = case when p_status <> 'failed' then comment_count else comment_count_at_sync end,
      last_collected_at = case when p_status = 'complete' then now() else last_collected_at end,
      -- Figures for a video that no longer exists must not be kept.
      view_count = case when p_status <> 'unavailable' then view_count end,
      like_count = case when p_status <> 'unavailable' then like_count end,
      comment_count = case when p_status <> 'unavailable' then comment_count end
  where id = p_source and workspace_id = v_run.workspace_id and last_ingestion_run_id = p_run;
  if p_status = 'unavailable' then
    update public.content_sources set comment_count_at_sync = null where id = p_source and workspace_id = v_run.workspace_id;
  end if;
  if p_status = 'complete' and p_pass_started is not null then
    update public.comments set removed_from_source_at = now()
    where workspace_id = v_run.workspace_id and content_source_id = p_source
      and last_seen_at < p_pass_started and removed_from_source_at is null;
  end if;
  -- The video is gone or its comments are closed: nothing here can be confirmed any more.
  if p_status in ('unavailable', 'comments_disabled') then
    update public.comments set removed_from_source_at = now()
    where workspace_id = v_run.workspace_id and content_source_id = p_source
      and last_seen_at is not null and removed_from_source_at is null;
  end if;
  update public.ingestion_runs
  set videos_processed = videos_processed + 1, items_failed = items_failed + (p_status = 'failed')::integer where id = p_run;
  perform private.end_workflow();
end;
$$;

-- As 0015, but unchanged videos are read again after 14 days instead of 25. With 25, a
-- sync on day 24 would skip a video whose comments are deleted on day 28.
create or replace function private.source_is_due(s public.content_sources, r public.ingestion_runs)
returns boolean
language sql stable
set search_path = ''
as $$
  select s.workspace_id = r.workspace_id and s.integration_id = r.integration_id and s.platform = 'YouTube'
     and s.collection_status = 'Active' and s.last_ingestion_run_id is distinct from r.id
     and (r.params ->> 'source_id' is null or s.id = (r.params ->> 'source_id')::uuid)
     and (r.params ->> 'from' is null or s.published_at >= (r.params ->> 'from')::date)
     and (r.params ->> 'to' is null or s.published_at < (r.params ->> 'to')::date + 1)
     and ((r.params ->> 'full_refresh')::boolean
          or s.ingestion_status not in ('complete', 'comments_disabled', 'unavailable')
          or s.comment_count is distinct from s.comment_count_at_sync
          or s.ingestion_checked_at is null
          or s.ingestion_checked_at < now() - interval '14 days');
$$;

-- Deletes YouTube data older than its last confirmation by the API. Comments a person or
-- a seed added (last_seen_at is null) are never touched. Returns what was done.
create or replace function private.purge_expired_youtube_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cut        constant timestamptz := now() - interval '28 days';
  v_ws         uuid;
  v_comments   integer;
  v_identities integer;
  v_scrubbed   integer;
  v_videos     integer;
  v_counts     jsonb;
  v_result     jsonb := '{}'::jsonb;
begin
  perform private.begin_workflow('ingestion');   -- names being deleted must not be copied to the audit log
  for v_ws in select w.id from public.workspaces w order by w.id loop
    perform private.lock_authors(v_ws);

    -- AI results of these comments go with them (cascade).
    delete from public.comments c
    using public.content_sources s
    where c.workspace_id = v_ws and c.last_seen_at < v_cut
      and s.workspace_id = c.workspace_id and s.id = c.content_source_id and s.platform = 'YouTube';
    get diagnostics v_comments = row_count;

    delete from public.social_identities i
    where i.workspace_id = v_ws and i.platform = 'YouTube' and i.created_at < v_cut
      and i.person_profile_id is null and i.candidate_profile_id is null
      and not exists (select 1 from public.comments c where c.workspace_id = i.workspace_id and c.social_identity_id = i.id);
    get diagnostics v_identities = row_count;

    -- A link made by a person is kept; the name and picture are not. A later sync fills them in again.
    update public.social_identities i
    set username = 'expired', display_name = 'YouTube account', avatar_url = null, bio_snippet = null
    where i.workspace_id = v_ws and i.platform = 'YouTube' and i.created_at < v_cut and i.username <> 'expired'
      and not exists (select 1 from public.comments c where c.workspace_id = i.workspace_id and c.social_identity_id = i.id);
    get diagnostics v_scrubbed = row_count;

    -- The row keeps its id and what people set (type, on/off); everything from the API goes.
    update public.content_sources s
    set title = 'YouTube video ' || s.external_content_id, account_name = 'YouTube', description = null, thumbnail_url = null,
        published_at = null, view_count = null, like_count = null, comment_count = null, comment_count_at_sync = null,
        metadata_synced_at = null,
        ingestion_status = case when s.ingestion_status = 'unavailable' then 'unavailable' else 'not_synced' end
    where s.workspace_id = v_ws and s.platform = 'YouTube' and s.metadata_synced_at < v_cut;
    get diagnostics v_videos = row_count;

    if v_comments + v_identities + v_scrubbed + v_videos > 0 then
      v_counts := jsonb_build_object('comments', v_comments, 'identities', v_identities,
                                     'identities_cleared', v_scrubbed, 'videos_cleared', v_videos);
      insert into audit.audit_log (workspace_id, actor_kind, table_name, action, new_data)
      values (v_ws, 'system', 'comments', 'youtube_expiry', v_counts);
      v_result := v_result || jsonb_build_object(v_ws::text, v_counts);
    end if;
  end loop;
  perform private.end_workflow();
  return v_result;
end;
$$;

revoke all on function private.identity_hash(uuid, public.platform, text), private.lock_authors(uuid, boolean),
  private.purge_expired_youtube_data() from public, anon, authenticated, service_role;

comment on table public.workspace_retention_policies is
  'Per-workspace retention in days (D15). Defaults are proposals pending legal review (legal_reviewed_at is null). YouTube API data ignores these: it is deleted 28 days after its last refresh (0016).';

-- -----------------------------------------------------------------------------
-- 3. Fast comment view
-- -----------------------------------------------------------------------------
-- Newest comments of one author, straight from the index. Replaces the index on the same first columns.
create index comments_ws_identity_published_idx on public.comments (workspace_id, social_identity_id, published_at desc);
drop index public.comments_ws_identity_idx;

create or replace view public.v_comments with (security_invoker = true) as
select c.id, c.workspace_id, c.content_source_id, c.social_identity_id, c.parent_comment_id, c.interaction_type,
       c.external_comment_id, c.external_parent_id, c.comment_text, c.like_count, c.published_at, c.collected_at,
       c.processing_status, c.category, c.sentiment, c.business_intent, c.editorial_relevance,
       c.partnership_interest, c.sponsorship_interest, c.event_interest, c.advisory_interest, c.industry,
       c.relevance_score, c.industry_keywords, c.suggested_opportunity, c.is_business_relevant,
       c.classification_analysis_id, c.classified_at, c.relevance_overridden_by, c.relevance_overridden_at,
       c.created_at, c.updated_at,
       s.platform, s.title as content_title, s.url as content_url,
       i.person_profile_id as commenter_id, i.username as commenter_username,
       i.display_name as commenter_display_name, i.avatar_url as commenter_avatar_url, i.match_status,
       -- One indexed lookup per kind of relation. A single OR would compare every comment with every other.
       array(
         select x.id from (
           (select r.id, r.published_at from public.comments r
            where r.workspace_id = c.workspace_id and r.social_identity_id = c.social_identity_id and r.id <> c.id
            order by r.published_at desc limit 50)
           union
           (select r.id, r.published_at from public.social_identities ri
            join public.comments r on r.workspace_id = ri.workspace_id and r.social_identity_id = ri.id
            where ri.workspace_id = c.workspace_id and ri.person_profile_id = i.person_profile_id and r.id <> c.id
            order by r.published_at desc limit 50)
           union
           (select r.id, r.published_at from public.comments r
            where r.workspace_id = c.workspace_id and r.id = c.parent_comment_id)
           union
           (select r.id, r.published_at from public.comments r
            where r.workspace_id = c.workspace_id and r.parent_comment_id = c.id
            order by r.published_at desc limit 50)) x
         order by x.published_at desc limit 50) as related_comment_ids,
       c.reply_count, c.source_updated_at, c.last_seen_at, c.removed_from_source_at,
       c.classification_attempts, c.classification_error
from public.comments c
join public.content_sources s on s.workspace_id = c.workspace_id and s.id = c.content_source_id
join public.social_identities i on i.workspace_id = c.workspace_id and i.id = c.social_identity_id;
