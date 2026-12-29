-- Reverses migration 0021 by hand. NOT run by any tool.
-- It DELETES everything imported from Facebook and Instagram, and the stored Page tokens. YouTube data is not touched.
-- First remove the functions facebook-*, instagram-* and meta-webhook, and publish the previous website.
-- 0020 (an unused enum value) stays: PostgreSQL cannot remove it.
-- Then tell the CLI:  npx supabase migration repair --remote --status reverted 20261226000021
-- Function bodies below are those of 0015, 0018 and 0019.
set client_encoding = 'UTF8';
begin;
select cron.unschedule('meta-data-expiry');
select private.drop_meta_connection(i.id, true, 'Facebook and Instagram were removed') from public.integrations i where i.provider in ('facebook', 'instagram');
delete from public.ingestion_runs where kind in ('facebook_sync', 'instagram_sync');
-- Rows that a member typed in with the new type would no longer be valid.
update public.content_sources set source_type = 'Instagram Reel' where source_type = 'Instagram Post';

create or replace function audit.without_youtube_data(p_table text, p_row jsonb, p_data jsonb)
returns jsonb
language sql immutable
set search_path = ''
as $$
  select case
    when p_data is null then null
    when p_table = 'integrations' and p_row ->> 'provider' = 'youtube' then
      p_data || case when p_data ->> 'account_label' is not null then '{"account_label": "[not kept]"}'::jsonb else '{}'::jsonb end
             || case when p_data ->> 'last_error' is not null then '{"last_error": "[not kept]"}'::jsonb else '{}'::jsonb end   -- can name a video
             || case when jsonb_typeof(p_data -> 'config') = 'object'
                     then jsonb_build_object('config', (p_data -> 'config') - array['channel_id', 'uploads_playlist_id', 'handle', 'thumbnail_url']) else '{}'::jsonb end
    when p_table = 'content_sources' and (p_row ->> 'metadata_synced_at' is not null or p_row ->> 'from_youtube' = 'true') then
      p_data || coalesce((select jsonb_object_agg(d.key, '[not kept]') from jsonb_each_text(p_data) d
                          where d.value is not null and d.key in ('url', 'external_content_id', 'channel_external_id', 'title', 'account_name', 'description', 'thumbnail_url',
                            'view_count', 'like_count', 'comment_count', 'comment_count_at_sync', 'ingestion_error')), '{}'::jsonb)
    else p_data end
$$;

create or replace function private.source_is_due(s public.content_sources, r public.ingestion_runs)
returns boolean
language sql stable
set search_path = ''
as $$
  select s.workspace_id = r.workspace_id and s.integration_id = r.integration_id and s.platform = 'YouTube'
     and s.collection_status = 'Active' and s.last_ingestion_run_id is distinct from r.id
     and (r.params ->> 'source_id' is null or s.id = (r.params ->> 'source_id')::uuid)
     and (not r.params ? 'video_ids' or r.params -> 'video_ids' ? s.external_content_id)
     and (r.params ->> 'from' is null or s.published_at >= (r.params ->> 'from')::timestamp at time zone 'UTC')
     and (r.params ->> 'to' is null or s.published_at < ((r.params ->> 'to')::date + 1)::timestamp at time zone 'UTC')
     and ((r.params ->> 'full_refresh')::boolean
          or s.ingestion_status not in ('complete', 'comments_disabled', 'unavailable')
          or s.comment_count is distinct from s.comment_count_at_sync
          or s.ingestion_checked_at is null
          or s.ingestion_checked_at < now() - interval '14 days');
$$;

create or replace function private.delete_replies_to(p_workspace uuid, p_identities uuid[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.comments r
  using public.comments c, public.content_sources s
  where c.workspace_id = p_workspace and c.social_identity_id = any (p_identities)
    and s.workspace_id = c.workspace_id and s.id = c.content_source_id and s.platform = 'YouTube'
    and r.workspace_id = c.workspace_id and r.content_source_id = c.content_source_id
    and (r.external_parent_id = c.external_comment_id or r.parent_comment_id = c.id)
    and r.social_identity_id <> all (p_identities);   -- their own are deleted and counted by the caller
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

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

create or replace function private.after_restore(p_list jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws       uuid := (p_list ->> 'workspace_id')::uuid;
  v_profiles uuid[];
  v_other    uuid;
  v_added    integer;
  v_jobs     integer;
  v_erased   integer := 0;
  v_result   jsonb;
begin
  if p_list is null or p_list ->> 'format' is distinct from 'channeliam-erasure-list-1'
     or jsonb_typeof(p_list -> 'accounts') is distinct from 'array' or jsonb_typeof(p_list -> 'profiles') is distinct from 'array' then
    raise exception 'This is not an erasure list. Without it, erased people could come back' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.workspaces w where w.id = v_ws) then
    raise exception 'The list belongs to a workspace that is not in this database' using errcode = 'invalid_parameter_value';
  end if;

  -- A restored job would go on importing.
  update public.ingestion_runs
  set status = 'failed', outcome_code = 'cancelled', error = 'Stopped after a backup was restored', finished_at = now(),
      cursor = null, lease_token = null, lease_expires_at = null
  where status in ('queued', 'running');
  get diagnostics v_jobs = row_count;

  insert into private.erased_identities (workspace_id, platform, id_hash, erased_at)
  select v_ws, x.platform, x.code, coalesce(x.erased_at, now())
  from jsonb_to_recordset(p_list -> 'accounts') as x(platform public.platform, code text, erased_at timestamptz)
  on conflict do nothing;
  get diagnostics v_added = row_count;
  select coalesce(array_agg(x::uuid), '{}') into v_profiles from jsonb_array_elements_text(p_list -> 'profiles') x;

  v_erased := private.reapply_erasures(v_ws, v_profiles);
  -- Keeps the record for the next list, also of profiles this backup did not contain.
  insert into audit.audit_log (workspace_id, actor_kind, table_name, record_id, action)
  select v_ws, 'system', 'person_profiles', p.id, 'erase_person' from unnest(v_profiles) p(id)
  where not exists (select 1 from audit.audit_log a where a.workspace_id = v_ws and a.table_name = 'person_profiles'
                    and a.record_id = p.id and a.action = 'erase_person');
  for v_other in select w.id from public.workspaces w where w.id <> v_ws loop
    v_erased := v_erased + private.reapply_erasures(v_other);
  end loop;

  v_result := jsonb_build_object('list_exported_at', p_list -> 'exported_at', 'codes_added', v_added, 'people_erased_again', v_erased,
    'jobs_stopped', v_jobs, 'expired_youtube_data', private.purge_expired_youtube_data(), 'old_records', private.purge_old_records());

  if exists (select 1 from public.person_profiles where id = any (v_profiles))
     or exists (select 1 from public.social_identities i join private.erased_identities x on x.workspace_id = i.workspace_id
                and x.platform = i.platform and x.id_hash = private.identity_hash(i.workspace_id, i.platform, i.platform_user_id)) then
    raise exception 'Erased data is still present. Nothing was changed; do not open the app';
  end if;
  insert into audit.audit_log (workspace_id, actor_kind, table_name, action, new_data)
  values (v_ws, 'system', 'workspaces', 'after_restore', v_result);
  return v_result;
end;
$$;

drop trigger social_identities_guard_meta on public.social_identities;
drop trigger integration_secrets_drop_token on private.integration_secrets;
drop trigger integration_secrets_replace_token on private.integration_secrets;
drop table private.meta_logins, private.meta_events;
drop function public.authorize_meta_action(uuid, text, text), public.begin_meta_login(uuid, uuid, text, text),
  public.use_meta_state(uuid, uuid, text, text), public.save_meta_login(uuid, uuid, text, text, text, text[], timestamptz),
  public.get_meta_login(uuid, uuid, text), public.save_meta_connection(uuid, uuid, text, jsonb, text), public.get_meta_connection(uuid, text),
  public.record_meta_check(uuid, text, text, text, text, integer), public.disconnect_meta(uuid, text, boolean), public.forget_meta_user(text),
  public.start_meta_run(uuid, text, jsonb), public.resume_meta_run(uuid), public.claim_meta_run(uuid, text),
  public.finish_meta_run(uuid, uuid, text, text, integer), public.upsert_meta_posts(uuid, uuid, jsonb, jsonb, integer),
  public.upsert_meta_comments(uuid, uuid, uuid, jsonb, jsonb, integer), public.process_meta_events(jsonb), public.meta_overview(uuid);
drop function private.drop_vault_secret(), private.meta_provider(text), private.meta_platform(public.integration_provider),
  private.meta_account(public.integration_provider, jsonb), private.meta_status(text), private.meta_user_hash(text),
  private.assert_no_meta_job(uuid, public.integration_provider), private.delete_orphan_commenters(uuid),
  private.drop_meta_connection(uuid, boolean, text), private.meta_job(public.ingestion_runs),
  private.store_meta_comments(uuid, public.platform, uuid, jsonb, boolean), private.guard_meta_commenter(), private.purge_expired_meta_data();
drop index public.comments_external_idx;
alter table private.integration_secrets drop column owner_hash;
grant select, insert, update, delete on private.integration_secrets to service_role;
alter table public.ingestion_runs drop constraint ingestion_runs_kind_check,
  add constraint ingestion_runs_kind_check check (kind in ('youtube_sync', 'comment_classification'));
alter table public.content_sources drop column from_meta, drop constraint content_sources_type_matches_platform,
  add constraint content_sources_type_matches_platform check (
       (platform = 'YouTube'   and source_type in ('YouTube Editorial', 'YouTube Interview', 'YouTube Business Story', 'YouTube Video'))
    or (platform = 'Instagram' and source_type = 'Instagram Reel')
    or (platform = 'Facebook'  and source_type = 'Facebook Post')
    or (platform = 'Meta Ads'  and source_type = 'Meta Campaign'));
alter table public.integrations drop column collection_enabled;
comment on column public.integrations.pilot_mode is
  'YouTube only: imports are limited to chosen videos, dates and a comment limit, and to the owner. Changed only by a migration.';
commit;
