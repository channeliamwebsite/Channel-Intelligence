-- Reverses migrations 0017 and 0016 by hand. NOT run by any tool.
-- Afterwards nothing deletes expired YouTube data, and erased people can be imported again:
-- the list of erased accounts is dropped. Save private.erased_identities first if it has rows.
-- Data that was already deleted does not come back. Then tell the CLI:
--   npx supabase migration repair --remote --status reverted 20261219000017 20261219000016
-- Function bodies below are those of 0012 and 0015.
begin;
-- Works whether or not 0017 was applied. pg_cron itself stays installed.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobname) from cron.job where jobname = 'youtube-data-expiry';
  end if;
end;
$$;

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
begin
  perform private.begin_workflow('ingestion');
  v_run := private.touch_run(p_run, p_lease, p_cursor, p_units);
  if not exists (select 1 from public.content_sources s
                 where s.id = p_source and s.workspace_id = v_run.workspace_id and s.last_ingestion_run_id = p_run) then
    raise exception 'This video is not part of the job' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.social_identities as i (
    workspace_id, platform, platform_user_id, username, display_name, public_profile_url, avatar_url, is_placeholder)
  select distinct on (k.author_key)
    v_run.workspace_id, 'YouTube', k.author_key, left(coalesce(nullif(btrim(c.author_name), ''), 'unknown'), 200),
    left(coalesce(nullif(btrim(c.author_name), ''), 'Unknown author'), 300),
    case when c.author_channel_id is not null then 'https://www.youtube.com/channel/' || c.author_channel_id end,
    case when c.author_avatar_url ~* '^https://' then left(c.author_avatar_url, 2048) end, c.author_channel_id is null
  from jsonb_to_recordset(p_comments) as c(id text, author_name text, author_channel_id text, author_avatar_url text)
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
      from jsonb_to_recordset(p_comments) as c(id text, parent_id text, author_channel_id text, text text,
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
  update public.ingestion_runs
  set videos_processed = videos_processed + 1, items_failed = items_failed + (p_status = 'failed')::integer where id = p_run;
  perform private.end_workflow();
end;
$$;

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
          or s.ingestion_checked_at < now() - interval '25 days');
$$;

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
       array(
         select r.id from public.comments r
         left join public.social_identities ri on ri.workspace_id = r.workspace_id and ri.id = r.social_identity_id
         where r.workspace_id = c.workspace_id and r.id <> c.id
           and (r.social_identity_id = c.social_identity_id
                or (i.person_profile_id is not null and ri.person_profile_id = i.person_profile_id)
                or r.id = c.parent_comment_id or r.parent_comment_id = c.id)
         order by r.published_at desc
         limit 50) as related_comment_ids,
       c.reply_count, c.source_updated_at, c.last_seen_at, c.removed_from_source_at,
       c.classification_attempts, c.classification_error
from public.comments c
join public.content_sources s on s.workspace_id = c.workspace_id and s.id = c.content_source_id
join public.social_identities i on i.workspace_id = c.workspace_id and i.id = c.social_identity_id;

create index comments_ws_identity_idx on public.comments (workspace_id, social_identity_id);
drop index public.comments_ws_identity_published_idx;
drop function public.erase_identity(uuid), private.purge_expired_youtube_data(),
  private.lock_authors(uuid, boolean), private.identity_hash(uuid, public.platform, text);
drop table private.erased_identities;
comment on table public.workspace_retention_policies is
  'Per-workspace retention in days (D15). Defaults are proposals pending legal review (legal_reviewed_at is null). Purge jobs are added with pg_cron later.';
commit;
