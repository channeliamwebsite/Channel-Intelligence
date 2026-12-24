-- Reverses migration 0018 by hand. NOT run by any tool.
-- DANGER: afterwards a sync takes the whole channel again, without a comment limit, any
-- analyst can start it, and commenters' names are stored. Disconnect the channel first.
-- Commenters stored as a code stay as they are; erasing one afterwards no longer stops a
-- later import. Details already removed from the audit log do not come back. Then tell the CLI:
--   npx supabase migration repair --remote --status reverted 20261219000018
-- Function bodies below are those of 0010, 0015 and 0016.
set client_encoding = 'UTF8';   -- this file is UTF-8, whatever the terminal uses
begin;
create or replace function public.authorize_integration_action(p_workspace uuid, p_action text)
returns uuid
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_member(p_workspace, 'Workspace');
  if p_action in ('connect', 'test', 'disconnect') then
    perform private.assert_can(p_workspace, array['owner', 'admin']::public.workspace_role[], 'manage integrations');
  elsif p_action in ('sync', 'classify') then
    perform private.assert_can(p_workspace, array['owner', 'admin', 'analyst']::public.workspace_role[], 'run imports');
  else
    raise exception 'Unknown action' using errcode = 'invalid_parameter_value';
  end if;
  return (select auth.uid());
end;
$$;

create or replace function public.start_ingestion_run(p_workspace uuid, p_kind text, p_params jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p      jsonb := coalesce(p_params, '{}'::jsonb);
  v_int    public.integrations%rowtype;
  v_source uuid;
  v_from   date;
  v_to     date;
  v_max    integer;
  v_total  integer;
  v_id     uuid;
begin
  perform public.authorize_integration_action(p_workspace, case when p_kind = 'youtube_sync' then 'sync' else 'classify' end);
  if p_kind is null or p_kind not in ('youtube_sync', 'comment_classification') or jsonb_typeof(v_p) <> 'object' then
    raise exception 'Unknown job' using errcode = 'invalid_parameter_value';
  end if;
  v_source := nullif(v_p ->> 'source_id', '')::uuid;
  if v_source is not null and not exists (
       select 1 from public.content_sources s where s.id = v_source and s.workspace_id = p_workspace and s.platform = 'YouTube') then
    raise exception 'Video not found' using errcode = 'no_data_found';
  end if;

  if p_kind = 'youtube_sync' then
    select * into v_int from public.integrations where workspace_id = p_workspace and provider = 'youtube';
    if v_int.config ->> 'uploads_playlist_id' is null then
      raise exception 'Connect a YouTube channel first' using errcode = 'object_not_in_prerequisite_state';
    end if;
    if v_source is not null and not exists (
         select 1 from public.content_sources s where s.id = v_source and s.integration_id = v_int.id) then
      raise exception 'This video was not imported from the connected channel' using errcode = 'invalid_parameter_value';
    end if;
    v_from := nullif(v_p ->> 'from', '')::date;
    v_to   := nullif(v_p ->> 'to', '')::date;
    if v_from > v_to then
      raise exception 'The start date must be before the end date' using errcode = 'invalid_parameter_value';
    end if;
    v_p := jsonb_strip_nulls(jsonb_build_object('from', v_from, 'to', v_to, 'source_id', v_source,
             'include_comments', coalesce((v_p ->> 'include_comments')::boolean, true),
             'full_refresh', coalesce((v_p ->> 'full_refresh')::boolean, false) or v_source is not null));
  else
    select * into v_int from public.integrations where workspace_id = p_workspace and provider = 'gemini';
    v_max := least(greatest(coalesce((v_p ->> 'max_items')::integer, 200), 1), 2000);
    if (v_p ->> 'retry_failed')::boolean then
      update public.comments set classification_attempts = 0, classification_error = null
      where workspace_id = p_workspace and processing_status = 'Pending Classification' and classification_attempts >= 3
        and (v_source is null or content_source_id = v_source);
    end if;
    select count(*) into v_total from public.comments c
    where c.workspace_id = p_workspace and c.processing_status = 'Pending Classification' and c.classification_attempts < 3
      and c.removed_from_source_at is null and (v_source is null or c.content_source_id = v_source);
    if v_total = 0 then
      raise exception 'There are no comments waiting for classification' using errcode = 'object_not_in_prerequisite_state';
    end if;
    v_total := least(v_total, v_max);
    v_p := jsonb_strip_nulls(jsonb_build_object('max_items', v_max, 'source_id', v_source));
  end if;

  begin
    insert into public.ingestion_runs (workspace_id, integration_id, kind, requested_by, params, items_total)
    values (p_workspace, v_int.id, p_kind, (select auth.uid()), v_p, v_total)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'A job of this kind is already in progress' using errcode = 'object_not_in_prerequisite_state';
  end;
  return v_id;
end;
$$;

create or replace function public.cancel_ingestion_run(p_run uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ingestion_runs%rowtype;
begin
  select * into v_run from public.ingestion_runs where id = p_run for update;
  perform private.assert_member(v_run.workspace_id, 'Job');
  perform public.authorize_integration_action(v_run.workspace_id, case when v_run.kind = 'youtube_sync' then 'sync' else 'classify' end);
  if v_run.status not in ('queued', 'running') then
    raise exception 'This job has already finished' using errcode = 'object_not_in_prerequisite_state';
  end if;
  perform private.fail_run(p_run, 'cancelled', 'Cancelled by ' || private.actor_name());
end;
$$;

create or replace function public.resume_ingestion_run(p_run uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ingestion_runs%rowtype;
begin
  select * into v_run from public.ingestion_runs where id = p_run for update;
  perform private.assert_member(v_run.workspace_id, 'Job');
  perform public.authorize_integration_action(v_run.workspace_id, case when v_run.kind = 'youtube_sync' then 'sync' else 'classify' end);
  if v_run.status = 'succeeded' or v_run.outcome_code = 'cancelled' then
    raise exception 'This job cannot be resumed. Start a new one' using errcode = 'object_not_in_prerequisite_state';
  end if;
  if v_run.status = 'running' and v_run.lease_expires_at > now() then
    raise exception 'This job is still running' using errcode = 'object_not_in_prerequisite_state';
  end if;
  begin
    update public.ingestion_runs
    set status = 'queued', error = null, outcome_code = null, finished_at = null, slices = 0,
        lease_token = null, lease_expires_at = null
    where id = p_run;
  exception when unique_violation then
    raise exception 'A job of this kind is already in progress' using errcode = 'object_not_in_prerequisite_state';
  end;
  return p_run;
end;
$$;

create or replace function public.save_youtube_connection(p_workspace uuid, p_actor uuid, p_channel jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(p_channel ->> 'channel_id', '') !~ '^UC[A-Za-z0-9_-]{22}$' or coalesce(p_channel ->> 'uploads_playlist_id', '') = '' then
    raise exception 'Invalid channel' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.ingestion_runs where workspace_id = p_workspace and kind = 'youtube_sync' and status in ('queued', 'running')) then
    raise exception 'Wait for the current sync to finish, or cancel it, before changing the channel' using errcode = 'object_not_in_prerequisite_state';
  end if;
  update public.integrations
  set status = 'Connected', status_detail = 'Public channel data (API key)', last_error = null,
      account_label = left(p_channel ->> 'title', 300),
      config = jsonb_strip_nulls(jsonb_build_object(
        'channel_id', p_channel ->> 'channel_id', 'uploads_playlist_id', p_channel ->> 'uploads_playlist_id',
        'handle', p_channel ->> 'handle', 'thumbnail_url', p_channel ->> 'thumbnail_url',
        'daily_quota_budget', config -> 'daily_quota_budget')),
      connected_by = p_actor, connected_at = now(), last_tested_at = now()
  where workspace_id = p_workspace and provider = 'youtube';
end;
$$;

create or replace function public.upsert_youtube_videos(p_run uuid, p_lease uuid, p_videos jsonb, p_cursor jsonb, p_units integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ingestion_runs;
  v_n   integer;
begin
  perform private.begin_workflow('ingestion');
  v_run := private.touch_run(p_run, p_lease, p_cursor, p_units);
  insert into public.content_sources as s (
    workspace_id, platform, source_type, title, url, external_content_id, account_name, integration_id, published_at,
    description, thumbnail_url, channel_external_id, view_count, like_count, comment_count, metadata_synced_at, created_by)
  select distinct on (v.id)
    v_run.workspace_id, 'YouTube', 'YouTube Video', left(coalesce(nullif(btrim(v.title), ''), v.id), 500),
    'https://www.youtube.com/watch?v=' || v.id, v.id, left(coalesce(nullif(v.channel_title, ''), v.channel_id), 200),
    v_run.integration_id, v.published_at, left(v.description, 10000), v.thumbnail_url, v.channel_id,
    v.view_count, v.like_count, v.comment_count, now(), v_run.requested_by
  from jsonb_to_recordset(p_videos) as v(id text, title text, description text, thumbnail_url text, channel_id text,
    channel_title text, published_at timestamptz, view_count bigint, like_count bigint, comment_count bigint)
  where v.id ~ '^[A-Za-z0-9_-]{11}$'
  on conflict (workspace_id, platform, external_content_id) do update
  set title = excluded.title, account_name = excluded.account_name, integration_id = excluded.integration_id,
      published_at = excluded.published_at, description = excluded.description, thumbnail_url = excluded.thumbnail_url,
      channel_external_id = excluded.channel_external_id, view_count = excluded.view_count,
      like_count = excluded.like_count, comment_count = excluded.comment_count, metadata_synced_at = now(),
      ingestion_status = case when s.ingestion_status = 'unavailable' then 'not_synced' else s.ingestion_status end;
  get diagnostics v_n = row_count;
  update public.ingestion_runs set videos_found = videos_found + v_n where id = p_run;
  perform private.end_workflow();
  return v_n;
end;
$$;

create or replace function private.identity_hash(p_workspace uuid, p_platform public.platform, p_user_id text)
returns text
language sql stable
set search_path = ''
as $$ select encode(sha256(convert_to(p_workspace::text || '/' || p_platform::text || '/' || p_user_id, 'UTF8')), 'hex') $$;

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

create or replace function audit.log_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old    jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new    jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row    jsonb := coalesce(v_new, v_old);
  v_fields text[];
  v_o      jsonb := '{}'::jsonb;
  v_n      jsonb := '{}'::jsonb;
  k        text;
begin
  for k in select jsonb_object_keys(v_row) loop
    continue when k in ('search', 'updated_at', 'created_at');
    if tg_op = 'UPDATE' and (v_old -> k) is not distinct from (v_new -> k) then
      continue;
    end if;
    v_fields := array_append(v_fields, k);
    if v_old is not null then
      v_o := v_o || jsonb_build_object(k, case when jsonb_typeof(v_old -> k) = 'string' and length(v_old ->> k) > 500
                                               then to_jsonb(left(v_old ->> k, 500) || '…') else v_old -> k end);
    end if;
    if v_new is not null then
      v_n := v_n || jsonb_build_object(k, case when jsonb_typeof(v_new -> k) = 'string' and length(v_new ->> k) > 500
                                               then to_jsonb(left(v_new ->> k, 500) || '…') else v_new -> k end);
    end if;
  end loop;

  if tg_op = 'UPDATE' and v_fields is null then
    return null;                                            -- nothing meaningful changed
  end if;
  -- Data-principal erasure: keep the fact that a row was removed, never its content.
  if current_setting('channeliam.workflow', true) = 'erase_person' then
    v_o := null;
    v_n := null;
  end if;

  insert into audit.audit_log (workspace_id, actor_id, actor_kind, table_name, record_id, action,
                               changed_fields, old_data, new_data)
  values (
    case when tg_table_name = 'workspaces' then (v_row ->> 'id')::uuid else (v_row ->> 'workspace_id')::uuid end,
    (select auth.uid()), audit.actor_kind(), tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'user_id')::uuid,
    coalesce(nullif(current_setting('channeliam.workflow', true), ''), tg_op),
    v_fields,
    case when tg_op = 'INSERT' then null else v_o end,
    case when tg_op = 'DELETE' then null else v_n end);
  return null;
end;
$$;

-- as 0016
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

drop function private.delete_replies_to(uuid, uuid[]), private.youtube_pilot(uuid), public.refresh_youtube_channel(uuid, jsonb), audit.without_youtube_data(text, jsonb, jsonb);
update public.content_sources set ingestion_status = 'not_synced' where ingestion_status = 'limited';
alter table public.content_sources
  drop column from_youtube,
  drop constraint content_sources_ingestion_status_check,
  add constraint content_sources_ingestion_status_check check (ingestion_status in
    ('not_synced', 'in_progress', 'complete', 'comments_disabled', 'unavailable', 'failed'));
alter table public.integrations drop column pilot_mode, drop column store_commenter_names, drop column channel_synced_at;
commit;
