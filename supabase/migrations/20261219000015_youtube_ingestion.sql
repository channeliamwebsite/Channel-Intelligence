-- =============================================================================
-- 0015 · YouTube ingestion and comment classification
--
-- Additive: new columns on existing tables, new functions, two views with columns
-- appended. No new table. Reverse script: supabase/rollback/0015_down.sql.
--
-- Who may call what:
--   * members (authenticated): start / cancel / resume a job, disconnect, overview.
--     Role and two-step verification are checked inside, with the caller's own JWT.
--   * Edge Functions (service_role only): everything that writes imported data.
--
-- Rules kept in the database, not only in the worker:
--   * one active job per workspace and kind (unique index);
--   * a worker must hold the job's lease to write anything;
--   * comments are unique per workspace + video + platform comment id;
--   * classification never writes source text, leads, research jobs or approvals.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Columns
-- -----------------------------------------------------------------------------
alter table public.integrations
  add column quota_day        date,
  add column quota_units_used integer not null default 0 check (quota_units_used >= 0),
  add column last_tested_at   timestamptz;
comment on column public.integrations.quota_units_used is
  'API units this workspace used on quota_day (Pacific time, when YouTube resets). An estimate: other users of the same key are not counted.';

alter table public.content_sources
  drop constraint content_sources_type_matches_platform,
  add constraint content_sources_type_matches_platform check (
       (platform = 'YouTube'   and source_type in ('YouTube Editorial', 'YouTube Interview', 'YouTube Business Story', 'YouTube Video'))
    or (platform = 'Instagram' and source_type = 'Instagram Reel')
    or (platform = 'Facebook'  and source_type = 'Facebook Post')
    or (platform = 'Meta Ads'  and source_type = 'Meta Campaign')),
  add column description           text check (length(description) <= 10000),
  add column thumbnail_url         text check (thumbnail_url ~* '^https://' and length(thumbnail_url) <= 2048),
  add column channel_external_id   text check (length(channel_external_id) <= 200),
  add column view_count            bigint check (view_count >= 0),       -- null = not available
  add column like_count            bigint check (like_count >= 0),
  add column comment_count         bigint check (comment_count >= 0),
  add column metadata_synced_at    timestamptz,
  add column ingestion_status      text not null default 'not_synced' check (ingestion_status in
                                     ('not_synced', 'in_progress', 'complete', 'comments_disabled', 'unavailable', 'failed')),
  add column ingestion_error       text check (length(ingestion_error) <= 1000),
  add column ingestion_checked_at  timestamptz,
  add column comment_count_at_sync bigint,
  add column last_ingestion_run_id uuid,
  add constraint content_sources_last_run_fk foreign key (workspace_id, last_ingestion_run_id)
    references public.ingestion_runs (workspace_id, id) on delete set null (last_ingestion_run_id);
create index content_sources_ws_last_run_idx on public.content_sources (workspace_id, last_ingestion_run_id);

alter table public.social_identities
  add column is_placeholder boolean not null default false;
comment on column public.social_identities.is_placeholder is
  'The platform gave no author id for one comment. One placeholder per comment, so unknown authors are never merged.';

alter table public.comments
  add column source_updated_at            timestamptz,
  add column reply_count                  integer check (reply_count >= 0),
  add column last_seen_at                 timestamptz,
  add column removed_from_source_at       timestamptz,
  add column classification_attempts      smallint not null default 0,
  add column classification_error         text check (length(classification_error) <= 1000),
  add column classification_claimed_until timestamptz;

alter table public.ingestion_runs
  add column kind             text not null default 'youtube_sync' check (kind in ('youtube_sync', 'comment_classification')),
  add column requested_by     uuid references public.user_profiles(id) on delete set null,
  add column params           jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object'),
  add column items_total      integer check (items_total >= 0),
  add column items_failed     integer not null default 0 check (items_failed >= 0),
  add column videos_found     integer not null default 0 check (videos_found >= 0),
  add column videos_processed integer not null default 0 check (videos_processed >= 0),
  add column quota_units      integer not null default 0 check (quota_units >= 0),
  add column input_tokens     bigint not null default 0 check (input_tokens >= 0),
  add column output_tokens    bigint not null default 0 check (output_tokens >= 0),
  add column slices           integer not null default 0,
  add column outcome_code     text check (length(outcome_code) <= 60),
  add column lease_token      uuid,
  add column lease_expires_at timestamptz,
  add column updated_at       timestamptz not null default now();
create unique index ingestion_runs_one_active_idx on public.ingestion_runs (workspace_id, kind)
  where status in ('queued', 'running');
create index ingestion_runs_requested_by_idx on public.ingestion_runs (requested_by);
create trigger ingestion_runs_updated_at before update on public.ingestion_runs
  for each row execute function private.set_updated_at();

-- Bulk imports are recorded in ingestion_runs. Auditing every imported row for 24
-- months would bury the human edits the audit log exists for. All other writes,
-- including connect and disconnect, are still audited.
do $$
declare
  t text;
begin
  foreach t in array array['content_sources', 'social_identities', 'integrations'] loop
    execute format('drop trigger %I on public.%I', t || '_audit', t);
    execute format($f$create trigger %I after insert or update or delete on public.%I for each row
      when (coalesce(current_setting('channeliam.workflow', true), '') <> 'ingestion')
      execute function audit.log_change()$f$, t || '_audit', t);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Internal helpers
-- -----------------------------------------------------------------------------
create or replace function private.quota_today()
returns date
language sql stable
set search_path = ''
as $$ select (now() at time zone 'America/Los_Angeles')::date $$;

create or replace function private.fail_run(p_run uuid, p_code text, p_error text)
returns void
language sql
set search_path = ''
as $$
  update public.ingestion_runs
  set status = 'failed', outcome_code = p_code, error = left(p_error, 5000), finished_at = now(),
      lease_token = null, lease_expires_at = null
  where id = p_run;
$$;

-- Locks the job, proves the caller holds its lease, extends the lease, and books
-- API usage. Every worker write starts here.
create or replace function private.touch_run(p_run uuid, p_lease uuid, p_cursor jsonb, p_units integer)
returns public.ingestion_runs
language plpgsql
set search_path = ''
as $$
declare
  v_run public.ingestion_runs;
begin
  select * into v_run from public.ingestion_runs where id = p_run for update;
  if v_run.id is null or v_run.status <> 'running' or p_lease is null or v_run.lease_token is distinct from p_lease then
    raise exception 'This worker no longer owns the job' using errcode = 'object_not_in_prerequisite_state';
  end if;
  update public.ingestion_runs
  set cursor = coalesce(p_cursor, cursor),
      quota_units = quota_units + greatest(coalesce(p_units, 0), 0),
      lease_expires_at = now() + interval '3 minutes'
  where id = p_run
  returning * into v_run;
  if coalesce(p_units, 0) > 0 and v_run.integration_id is not null then
    update public.integrations
    set quota_units_used = case when quota_day = private.quota_today() then quota_units_used else 0 end + p_units,
        quota_day = private.quota_today()
    where id = v_run.integration_id;
  end if;
  return v_run;
end;
$$;

revoke all on function private.quota_today(), private.fail_run(uuid, text, text),
  private.touch_run(uuid, uuid, jsonb, integer) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Functions members call (own JWT)
-- -----------------------------------------------------------------------------
-- The Edge Functions call this with the caller's JWT before doing anything.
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

-- Creates a job. p_params (all optional):
--   youtube_sync:           from, to (dates), include_comments, full_refresh, source_id
--   comment_classification: max_items, source_id, retry_failed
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

-- Continues a stopped job from its saved place. Imported rows are never duplicated.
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

-- Imported videos and comments are kept. The API key is a server secret and is not touched.
create or replace function public.disconnect_youtube(p_workspace uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
begin
  perform public.authorize_integration_action(p_workspace, 'disconnect');
  for v_run in select id from public.ingestion_runs
               where workspace_id = p_workspace and kind = 'youtube_sync' and status in ('queued', 'running') for update loop
    perform private.fail_run(v_run, 'cancelled', 'The YouTube channel was disconnected');
  end loop;
  update public.integrations
  set status = 'Not Configured', status_detail = null, account_label = null, config = '{}'::jsonb,
      last_error = null, connected_by = null, connected_at = null, last_tested_at = null
  where workspace_id = p_workspace and provider = 'youtube';
end;
$$;

-- Totals for the dashboard cards. SECURITY INVOKER: the caller's RLS applies.
create or replace function public.ingestion_overview(p_workspace uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'videos',            (select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = 'YouTube' and s.metadata_synced_at is not null),
    'failed_videos',     (select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = 'YouTube' and s.ingestion_status = 'failed'),
    'comments_disabled', (select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = 'YouTube' and s.ingestion_status = 'comments_disabled'),
    'unavailable_videos',(select count(*) from public.content_sources s where s.workspace_id = p_workspace and s.platform = 'YouTube' and s.ingestion_status = 'unavailable'),
    'comments', c.total, 'pending', c.pending, 'classification_failed', c.failed, 'needs_refresh', c.stale)
  from (
    select count(*) filter (where c.last_seen_at is not null) as total,
           count(*) filter (where c.processing_status = 'Pending Classification' and c.classification_attempts < 3
                              and c.removed_from_source_at is null) as pending,
           count(*) filter (where c.processing_status = 'Pending Classification' and c.classification_attempts >= 3) as failed,
           count(*) filter (where c.last_seen_at < now() - interval '25 days') as stale
    from public.comments c where c.workspace_id = p_workspace) c;
$$;

-- -----------------------------------------------------------------------------
-- 4. Functions only the Edge Functions call (service_role)
-- -----------------------------------------------------------------------------
-- p_channel comes from YouTube's own answer, never from what the user typed.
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

-- Result of a connection test, or a credential problem met during a job.
create or replace function public.record_integration_check(
  p_workspace uuid, p_provider public.integration_provider, p_ok boolean, p_message text default null, p_units integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.begin_workflow('ingestion');
  update public.integrations
  set status = case
        when not p_ok then 'Error'
        when p_provider = 'youtube' and config ->> 'channel_id' is null then 'Not Configured'
        else 'Connected' end::public.integration_status,
      status_detail = case when p_ok then coalesce(left(p_message, 1000), status_detail) else status_detail end,
      last_error = case when p_ok then null else left(p_message, 5000) end,
      last_tested_at = now(),
      quota_units_used = case when quota_day = private.quota_today() then quota_units_used else 0 end + greatest(coalesce(p_units, 0), 0),
      quota_day = private.quota_today()
  where workspace_id = p_workspace and provider = p_provider;
  perform private.end_workflow();
end;
$$;

-- Takes the lease on a waiting (or abandoned) job. Null = nothing to do.
create or replace function public.claim_ingestion_run(p_run uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ingestion_runs%rowtype;
  v_int public.integrations%rowtype;
begin
  select * into v_run from public.ingestion_runs
  where id = p_run and (status = 'queued' or (status = 'running' and lease_expires_at < now()))
  for update skip locked;
  if v_run.id is null then
    return null;
  end if;
  if v_run.slices >= 400 then
    perform private.fail_run(p_run, 'step_limit', 'Stopped after 400 steps as a safety limit. Resume to continue.');
    return null;
  end if;
  update public.ingestion_runs
  set status = 'running', lease_token = gen_random_uuid(), lease_expires_at = now() + interval '3 minutes',
      slices = slices + 1, started_at = coalesce(started_at, now())
  where id = p_run returning * into v_run;
  select * into v_int from public.integrations where id = v_run.integration_id;
  return jsonb_build_object(
    'id', v_run.id, 'lease', v_run.lease_token, 'workspace_id', v_run.workspace_id, 'kind', v_run.kind,
    'params', v_run.params, 'cursor', v_run.cursor, 'config', coalesce(v_int.config, '{}'::jsonb),
    'quota_left', greatest(least(coalesce((v_int.config ->> 'daily_quota_budget')::integer, 8000), 10000)
                  - case when v_int.quota_day = private.quota_today() then v_int.quota_units_used else 0 end, 0));
end;
$$;

-- Books API usage and saves the place when there is no data to store.
create or replace function public.save_run_progress(p_run uuid, p_lease uuid, p_cursor jsonb, p_units integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.begin_workflow('ingestion');
  perform private.touch_run(p_run, p_lease, p_cursor, p_units);
  perform private.end_workflow();
end;
$$;

-- Hands the job over to the next worker slice.
create or replace function public.release_ingestion_run(p_run uuid, p_lease uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.touch_run(p_run, p_lease, null, 0);
  update public.ingestion_runs set status = 'queued', lease_token = null, lease_expires_at = null where id = p_run;
end;
$$;

create or replace function public.finish_ingestion_run(p_run uuid, p_lease uuid, p_code text, p_error text default null, p_units integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ingestion_runs;
begin
  perform private.begin_workflow('ingestion');
  v_run := private.touch_run(p_run, p_lease, null, p_units);
  if p_error is null then
    update public.ingestion_runs
    set status = 'succeeded', finished_at = now(), cursor = null, error = null, lease_token = null, lease_expires_at = null,
        outcome_code = case when items_failed > 0 then 'completed_with_errors' else coalesce(p_code, 'completed') end
    where id = p_run;
    update public.integrations set last_synced_at = now(), last_error = null, status = 'Connected'
    where id = v_run.integration_id;
  else
    perform private.fail_run(p_run, p_code, p_error);
    update public.integrations
    set last_error = left(p_error, 5000),
        -- Only credential or channel problems break the connection itself.
        status = case when p_code in ('invalid_key', 'api_not_enabled', 'channel_not_found', 'not_configured', 'billing')
                      then 'Error'::public.integration_status else status end
    where id = v_run.integration_id;
  end if;
  perform private.end_workflow();
end;
$$;

-- Adds or refreshes videos. source_type and collection_status belong to people and are never overwritten.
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

-- Picks the next video whose comments this job should read, and records it in the
-- cursor in the same transaction. Unchanged videos are skipped for up to 25 days.
create or replace function public.next_comment_source(p_run uuid, p_lease uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run    public.ingestion_runs;
  v_source public.content_sources%rowtype;
  v_cursor jsonb;
  v_left   integer;
begin
  perform private.begin_workflow('ingestion');
  v_run := private.touch_run(p_run, p_lease, null, 0);
  if v_run.items_total is null then
    select count(*) into v_left from public.content_sources s where private.source_is_due(s, v_run);
    update public.ingestion_runs set items_total = v_left where id = p_run;
  end if;
  select s.* into v_source from public.content_sources s
  where private.source_is_due(s, v_run)
  order by s.published_at desc nulls last, s.id limit 1;
  if v_source.id is null then
    perform private.end_workflow();
    return null;
  end if;
  update public.content_sources
  set last_ingestion_run_id = p_run, ingestion_status = 'in_progress', ingestion_error = null
  where id = v_source.id;
  v_cursor := jsonb_build_object('phase', 'comments', 'source_id', v_source.id, 'video_id', v_source.external_content_id,
                                 'comment_count', v_source.comment_count, 'started_at', now());
  update public.ingestion_runs set cursor = v_cursor where id = p_run;
  perform private.end_workflow();
  return v_cursor;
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
revoke all on function private.source_is_due(public.content_sources, public.ingestion_runs) from public, anon, authenticated;

-- Stores one page of comments and replies. Safe to run again with the same page.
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

-- An AI result describes one exact text. If the author edits the comment, the old
-- result no longer applies and the comment waits again. A person's decision is kept.
create or replace function private.reset_stale_classification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.classification_claimed_until := null;
  new.classification_attempts := 0;
  new.classification_error := null;
  if old.processing_status in ('Classified', 'Filtered Out') and old.relevance_overridden_at is null then
    new.processing_status := 'Pending Classification';
    new.category := null;            new.sentiment := null;            new.business_intent := null;
    new.editorial_relevance := null; new.relevance_score := null;      new.industry := null;
    new.industry_keywords := '{}';   new.suggested_opportunity := null; new.is_business_relevant := false;
    new.partnership_interest := false; new.sponsorship_interest := false;
    new.event_interest := false;     new.advisory_interest := false;
    new.classification_analysis_id := null; new.classified_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.reset_stale_classification() from public, anon, authenticated;
create trigger comments_reset_stale_classification before update of comment_text on public.comments
  for each row when (old.comment_text is distinct from new.comment_text)
  execute function private.reset_stale_classification();

-- Closes one video. Only a complete pass may conclude that a comment is gone from YouTube.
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

-- Hands out comments to classify, within the job's cap and the workspace's daily limit (D24).
create or replace function public.claim_comments_for_classification(p_run uuid, p_lease uuid, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run      public.ingestion_runs;
  v_day_left integer;
  v_job_left integer;
  v_items    jsonb;
begin
  v_run := private.touch_run(p_run, p_lease, null, 0);
  select w.ai_daily_classification_limit - (
           select count(*) from public.ai_analyses a
           where a.workspace_id = w.id and a.task = 'comment_classification'
             and a.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC')
  into v_day_left from public.workspaces w where w.id = v_run.workspace_id;
  v_job_left := (v_run.params ->> 'max_items')::integer - v_run.items_fetched;
  if v_job_left <= 0 then
    return jsonb_build_object('comments', '[]'::jsonb, 'reason', 'job_limit');
  end if;
  if v_day_left <= 0 then
    return jsonb_build_object('comments', '[]'::jsonb, 'reason', 'daily_limit');
  end if;

  with picked as (
    select c.id from public.comments c
    where c.workspace_id = v_run.workspace_id and c.processing_status = 'Pending Classification'
      and c.classification_attempts < 3 and c.removed_from_source_at is null
      and (c.classification_claimed_until is null or c.classification_claimed_until < now())
      and (v_run.params ->> 'source_id' is null or c.content_source_id = (v_run.params ->> 'source_id')::uuid)
    order by c.published_at desc, c.id
    limit least(greatest(p_limit, 1), 20, v_job_left, v_day_left)
    for update skip locked
  ), claimed as (
    update public.comments c set classification_claimed_until = now() + interval '5 minutes'
    from picked where c.id = picked.id returning c.*
  )
  select jsonb_agg(jsonb_build_object('id', c.id, 'text', c.comment_text, 'video_title', s.title,
                                      'parent_text', left(p.comment_text, 500)))
  into v_items
  from claimed c
  join public.content_sources s on s.id = c.content_source_id
  left join public.comments p on p.id = c.parent_comment_id;
  return jsonb_build_object('comments', coalesce(v_items, '[]'::jsonb), 'reason', case when v_items is null then 'none' end);
end;
$$;

-- Stores AI output. Every result is history in ai_analyses; the comment gets the
-- current values. Comments edited or decided on since they were claimed are left alone.
create or replace function public.record_comment_classifications(
  p_run uuid, p_lease uuid, p_model text, p_prompt_version text, p_results jsonb, p_failures jsonb,
  p_input_tokens integer, p_output_tokens integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run  public.ingestion_runs;
  v_min  integer;
  v_id   uuid;
  v_ok   integer := 0;
  v_bad  integer := 0;
  r      record;
begin
  v_run := private.touch_run(p_run, p_lease, null, 0);
  select min_business_relevance_for_research into v_min from public.workspaces where id = v_run.workspace_id;

  for r in
    select x.* from jsonb_to_recordset(coalesce(p_results, '[]'::jsonb)) as x(
      id uuid, label text, category public.comment_category, sentiment public.sentiment, business_intent public.intent_level,
      relevance_score integer, editorial_relevance integer, industry public.industry, industry_keywords text[],
      partnership_interest boolean, sponsorship_interest boolean, event_interest boolean, advisory_interest boolean,
      lead_indicators text[], suggested_opportunity text, confidence integer, summary text)
    join public.comments c on c.id = x.id and c.workspace_id = v_run.workspace_id
      and c.processing_status = 'Pending Classification' and c.classification_claimed_until is not null
    for update of c
  loop
    insert into public.ai_analyses (workspace_id, target_type, comment_id, task, provider, model, prompt_version, status,
                                    summary, confidence, extracted_signals, output)
    values (v_run.workspace_id, 'comment', r.id, 'comment_classification', 'gemini', p_model, p_prompt_version, 'succeeded',
            left(r.summary, 10000), r.confidence, coalesce(r.lead_indicators, '{}'), to_jsonb(r))
    returning id into v_id;
    update public.comments
    set category = r.category, sentiment = r.sentiment, business_intent = r.business_intent,
        relevance_score = r.relevance_score, editorial_relevance = r.editorial_relevance, industry = r.industry,
        industry_keywords = coalesce(r.industry_keywords, '{}'),
        partnership_interest = r.partnership_interest, sponsorship_interest = r.sponsorship_interest,
        event_interest = r.event_interest, advisory_interest = r.advisory_interest,
        suggested_opportunity = left(r.suggested_opportunity, 2000),
        is_business_relevant = r.category <> 'Irrelevant/Spam' and r.relevance_score >= v_min,
        processing_status = case when r.category = 'Irrelevant/Spam' then 'Filtered Out' else 'Classified' end::public.processing_status,
        classification_analysis_id = v_id, classified_at = now(), classification_error = null, classification_claimed_until = null
    where id = r.id;
    v_ok := v_ok + 1;
  end loop;

  for r in
    select x.* from jsonb_to_recordset(coalesce(p_failures, '[]'::jsonb)) as x(id uuid, error text)
    join public.comments c on c.id = x.id and c.workspace_id = v_run.workspace_id
      and c.processing_status = 'Pending Classification' and c.classification_claimed_until is not null
    for update of c
  loop
    insert into public.ai_analyses (workspace_id, target_type, comment_id, task, provider, model, prompt_version, status, error)
    values (v_run.workspace_id, 'comment', r.id, 'comment_classification', 'gemini', p_model, p_prompt_version, 'failed',
            left(coalesce(r.error, 'Unknown error'), 5000));
    update public.comments
    set classification_attempts = classification_attempts + 1, classification_error = left(r.error, 1000),
        classification_claimed_until = null
    where id = r.id;
    v_bad := v_bad + 1;
  end loop;

  update public.ingestion_runs
  set items_fetched = items_fetched + v_ok + v_bad, items_inserted = items_inserted + v_ok, items_failed = items_failed + v_bad,
      input_tokens = input_tokens + greatest(coalesce(p_input_tokens, 0), 0),
      output_tokens = output_tokens + greatest(coalesce(p_output_tokens, 0), 0)
  where id = p_run;
end;
$$;

-- Returns comments a stopped worker had claimed (outage, rate limit) without counting an attempt.
create or replace function public.release_claimed_comments(p_run uuid, p_lease uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ingestion_runs;
begin
  v_run := private.touch_run(p_run, p_lease, null, 0);
  update public.comments set classification_claimed_until = null
  where workspace_id = v_run.workspace_id and id = any (p_ids);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Execute rights (default deny)
-- -----------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'authorize_integration_action(uuid, text)', 'start_ingestion_run(uuid, text, jsonb)', 'cancel_ingestion_run(uuid)',
    'resume_ingestion_run(uuid)', 'disconnect_youtube(uuid)', 'ingestion_overview(uuid)']
  loop
    execute format('revoke all on function public.%s from public, anon, service_role', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array[
    'save_youtube_connection(uuid, uuid, jsonb)',
    'record_integration_check(uuid, public.integration_provider, boolean, text, integer)',
    'claim_ingestion_run(uuid)', 'save_run_progress(uuid, uuid, jsonb, integer)', 'release_ingestion_run(uuid, uuid)',
    'finish_ingestion_run(uuid, uuid, text, text, integer)', 'upsert_youtube_videos(uuid, uuid, jsonb, jsonb, integer)',
    'next_comment_source(uuid, uuid)', 'upsert_youtube_comments(uuid, uuid, uuid, jsonb, jsonb, integer)',
    'finish_comment_source(uuid, uuid, uuid, text, text, timestamptz, integer)',
    'claim_comments_for_classification(uuid, uuid, integer)',
    'record_comment_classifications(uuid, uuid, text, text, jsonb, jsonb, integer, integer)',
    'release_claimed_comments(uuid, uuid, uuid[])']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Views: same columns as 0011, new ones appended
-- -----------------------------------------------------------------------------
create or replace view public.v_content_sources with (security_invoker = true) as
select s.id, s.workspace_id, s.platform, s.source_type, s.title, s.url, s.external_content_id, s.account_name,
       s.collection_status, s.integration_id, s.published_at, s.last_collected_at, s.created_by,
       s.created_at, s.updated_at,
       (select count(*) from public.comments c
        where c.workspace_id = s.workspace_id and c.content_source_id = s.id)::integer as comments_collected,
       s.description, s.thumbnail_url, s.channel_external_id, s.view_count, s.like_count, s.comment_count,
       s.metadata_synced_at, s.ingestion_status, s.ingestion_error, s.ingestion_checked_at
from public.content_sources s;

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
