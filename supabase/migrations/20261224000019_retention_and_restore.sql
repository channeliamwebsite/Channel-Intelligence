-- =============================================================================
-- 0019 · Retention of other records, and erasures that survive a restored backup
--
-- 1. Every night, old records go: notifications and finished jobs after 90 days, the
--    change log after 24 months. The periods are those in workspace_retention_policies
--    (0003), which nothing applied until now. Its other categories are still not applied. Error messages about
--    YouTube go after 28 days.
-- 2. The export log keeps which filters were used, never what was typed into them.
-- 3. get_erasure_list() gives owners and admins the list of erasures to keep OUTSIDE the
--    database. It holds one-way codes and random record ids, no names or texts.
-- 4. private.after_restore(list) deletes erased people and expired data again after a
--    backup was restored. See docs/BACKUP_RESTORATION_PRIVACY_PROCEDURE.md.
--    The nightly job also deletes anyone the database itself knows as erased.
--
-- Needs 0018. Reverse script: supabase/rollback/0019_down.sql (run it before 0018_down).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Export log
-- -----------------------------------------------------------------------------
create or replace function private.filter_names(p_filters jsonb)
returns jsonb
language sql immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(k order by k) filter (where k ~ '^[A-Za-z_]{1,40}$'), '[]'::jsonb)
  from jsonb_object_keys(case when jsonb_typeof(p_filters) = 'object' then p_filters else '{}'::jsonb end) k
$$;
revoke all on function private.filter_names(jsonb) from public, anon, authenticated, service_role;

-- As 0010, plus: names of the filters only. A search text can name a person or a video.
create or replace function public.log_export(p_workspace uuid, p_entity text, p_row_count integer, p_filters jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_member(p_workspace) then
    raise exception 'Not a member of this workspace' using errcode = 'insufficient_privilege';
  end if;
  if p_entity not in ('comments', 'person_profiles', 'companies', 'qualified_leads', 'analytics')
     or p_row_count is null or p_row_count < 0 then
    raise exception 'Invalid export description' using errcode = 'invalid_parameter_value';
  end if;
  insert into audit.audit_log (workspace_id, actor_id, actor_kind, table_name, action, new_data)
  values (p_workspace, (select auth.uid()), 'user', p_entity, 'export',
          jsonb_build_object('row_count', p_row_count, 'filters', private.filter_names(p_filters)));
end;
$$;

update audit.audit_log
set new_data = new_data || jsonb_build_object('filters', private.filter_names(new_data -> 'filters'))
where action = 'export' and jsonb_typeof(new_data -> 'filters') = 'object';

-- -----------------------------------------------------------------------------
-- 2. Erasure without a signed-in user, for the nightly job and after a restore
-- -----------------------------------------------------------------------------
-- The bodies of 0018, without the permission checks. Null = there was nothing to erase.
create or replace function private.erase_profile_data(p_profile uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_p          public.person_profiles%rowtype;
  v_identities uuid[];
  v_counts     jsonb;
  v_records    uuid[];
  v_replies    integer;
begin
  select * into v_p from public.person_profiles where id = p_profile for update;
  if v_p.id is null then
    return null;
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
  v_replies := private.delete_replies_to(v_p.workspace_id, v_identities);
  if v_replies > 0 then
    v_counts := v_counts || jsonb_build_object('replies', v_replies);
  end if;
  delete from public.comments where workspace_id = v_p.workspace_id and social_identity_id = any (v_identities);
  delete from public.social_identities where workspace_id = v_p.workspace_id and id = any (v_identities);
  delete from public.person_profiles where id = v_p.id;   -- cascades: evidence, notes, jobs, events, analyses

  update audit.audit_log set old_data = null, new_data = null
  where workspace_id = v_p.workspace_id and record_id = any (v_records);
  insert into audit.audit_log (workspace_id, actor_id, actor_kind, table_name, record_id, action, new_data)
  values (v_p.workspace_id, (select auth.uid()), audit.actor_kind(), 'person_profiles', v_p.id, 'erase_person', v_counts);
  perform private.end_workflow();
  return v_counts;
end;
$$;

create or replace function private.erase_identity_data(p_identity uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_i      public.social_identities%rowtype;
  v_counts jsonb;
  v_replies integer;
begin
  select * into v_i from public.social_identities where id = p_identity;
  perform private.begin_workflow('erase_person');
  perform private.lock_authors(v_i.workspace_id);
  select * into v_i from public.social_identities where id = p_identity for update;
  if v_i.id is null then
    perform private.end_workflow();
    return null;
  end if;

  insert into private.erased_identities (workspace_id, platform, id_hash)
  values (v_i.workspace_id, v_i.platform, private.identity_hash(v_i.workspace_id, v_i.platform, v_i.platform_user_id))
  on conflict do nothing;
  v_counts := jsonb_build_object('identities', 1, 'comments',
    (select count(*) from public.comments c where c.workspace_id = v_i.workspace_id and c.social_identity_id = v_i.id));
  v_replies := private.delete_replies_to(v_i.workspace_id, array[v_i.id]);
  if v_replies > 0 then
    v_counts := v_counts || jsonb_build_object('replies', v_replies);
  end if;
  delete from public.comments where workspace_id = v_i.workspace_id and social_identity_id = v_i.id;
  delete from public.social_identities where id = v_i.id;

  update audit.audit_log set old_data = null, new_data = null
  where workspace_id = v_i.workspace_id and record_id = v_i.id;
  insert into audit.audit_log (workspace_id, actor_id, actor_kind, table_name, record_id, action, new_data)
  values (v_i.workspace_id, (select auth.uid()), audit.actor_kind(), 'social_identities', v_i.id, 'erase_person', v_counts);
  perform private.end_workflow();
  return v_counts;
end;
$$;

revoke all on function private.erase_profile_data(uuid), private.erase_identity_data(uuid) from public, anon, authenticated, service_role;

create or replace function public.erase_person(p_profile uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.person_profiles%rowtype;
begin
  select * into v_p from public.person_profiles where id = p_profile for update;
  perform private.assert_member(v_p.workspace_id, 'Profile');
  if not private.is_admin(v_p.workspace_id) then
    raise exception 'Only owners and admins can erase a person' using errcode = 'insufficient_privilege',
      hint = 'Owners and admins need a two-step-verified session.';
  end if;
  return private.erase_profile_data(p_profile);
end;
$$;

create or replace function public.erase_identity(p_identity uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.social_identities%rowtype;
begin
  select * into v_i from public.social_identities where id = p_identity;
  perform private.assert_member(v_i.workspace_id, 'Commenter');
  if not private.is_admin(v_i.workspace_id) then
    raise exception 'Only owners and admins can erase a person' using errcode = 'insufficient_privilege',
      hint = 'Owners and admins need a two-step-verified session.';
  end if;
  perform private.lock_authors(v_i.workspace_id);
  select * into v_i from public.social_identities where id = p_identity for update;
  if v_i.id is null then
    raise exception 'Commenter not found' using errcode = 'no_data_found';
  end if;
  if v_i.person_profile_id is not null then
    raise exception 'This commenter is linked to a person profile. Erase the profile instead' using errcode = 'object_not_in_prerequisite_state';
  end if;
  return private.erase_identity_data(p_identity);
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. The list to keep outside the database
-- -----------------------------------------------------------------------------
create or replace function public.get_erasure_list(p_workspace uuid)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin(p_workspace) then
    raise exception 'Only owners and admins can read the erasure list' using errcode = 'insufficient_privilege',
      hint = 'Owners and admins need a two-step-verified session.';
  end if;
  return jsonb_build_object(
    'format', 'channeliam-erasure-list-1', 'workspace_id', p_workspace, 'exported_at', now(),
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('platform', x.platform, 'code', x.id_hash, 'erased_at', x.erased_at) order by x.erased_at, x.id_hash), '[]'::jsonb)
                 from private.erased_identities x where x.workspace_id = p_workspace),
    'profiles', (select coalesce(jsonb_agg(distinct a.record_id), '[]'::jsonb) from audit.audit_log a
                 where a.workspace_id = p_workspace and a.table_name = 'person_profiles' and a.action = 'erase_person' and a.record_id is not null));
end;
$$;
revoke all on function public.get_erasure_list(uuid) from public, anon, service_role;
grant execute on function public.get_erasure_list(uuid) to authenticated;

-- Deletes everyone who is on the erased list but has data again.
create or replace function private.reapply_erasures(p_workspace uuid, p_profiles uuid[] default '{}')
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_n  integer := 0;
begin
  for v_id in
    select p.id from public.person_profiles p
    where p.workspace_id = p_workspace and (p.id = any (p_profiles) or exists (
      select 1 from audit.audit_log a where a.table_name = 'person_profiles' and a.record_id = p.id
        and a.workspace_id = p.workspace_id and a.action = 'erase_person'))
  loop
    v_n := v_n + (private.erase_profile_data(v_id) is not null)::integer;
  end loop;
  for v_id in
    select i.id from public.social_identities i
    join private.erased_identities x on x.workspace_id = i.workspace_id and x.platform = i.platform
      and x.id_hash = private.identity_hash(i.workspace_id, i.platform, i.platform_user_id)
    where i.workspace_id = p_workspace
  loop
    v_n := v_n + (private.erase_identity_data(v_id) is not null)::integer;
  end loop;
  return v_n;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Old records
-- -----------------------------------------------------------------------------
create or replace function private.retention_cut(p_workspace uuid, p_category public.retention_category, p_default integer)
returns timestamptz
language sql stable
set search_path = ''
as $$
  select now() - make_interval(days => coalesce(
    (select r.retention_days from public.workspace_retention_policies r where r.workspace_id = p_workspace and r.category = p_category), p_default))
$$;

create or replace function private.purge_old_records()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws     uuid;
  v_n      integer[];
  v_k      integer;
  v_counts jsonb;
  v_result jsonb := '{}'::jsonb;
begin
  perform private.begin_workflow('ingestion');   -- routine deletions are counted below, not logged row by row
  for v_ws in select w.id from public.workspaces w order by w.id loop
    v_n := '{}';
    delete from public.notifications n
    where n.workspace_id = v_ws and n.created_at < private.retention_cut(v_ws, 'notifications', 90);
    get diagnostics v_k = row_count; v_n := v_n || v_k;

    delete from public.ingestion_runs j
    where j.workspace_id = v_ws and j.status not in ('queued', 'running')
      and coalesce(j.finished_at, j.created_at) < private.retention_cut(v_ws, 'ingestion_runs', 90);
    get diagnostics v_k = row_count; v_n := v_n || v_k;

    delete from audit.audit_log a
    where a.workspace_id = v_ws and a.occurred_at < private.retention_cut(v_ws, 'audit_log', 730);
    get diagnostics v_k = row_count; v_n := v_n || v_k;

    -- Messages about YouTube can name a video.
    update public.content_sources s set ingestion_error = null
    where s.workspace_id = v_ws and s.platform = 'YouTube' and s.ingestion_error is not null
      and coalesce(s.ingestion_checked_at, '-infinity') < now() - interval '28 days';
    get diagnostics v_k = row_count; v_n := v_n || v_k;
    update public.integrations g set last_error = null
    where g.workspace_id = v_ws and g.provider = 'youtube' and g.last_error is not null
      and coalesce(g.last_tested_at, '-infinity') < now() - interval '28 days'
      and not exists (select 1 from public.ingestion_runs j where j.workspace_id = v_ws and j.kind = 'youtube_sync'
                      and coalesce(j.finished_at, j.created_at) >= now() - interval '28 days');
    get diagnostics v_k = row_count; v_n[4] := v_n[4] + v_k;

    if (select sum(x) from unnest(v_n) x) > 0 then
      v_counts := jsonb_build_object('notifications', v_n[1], 'jobs', v_n[2], 'log_entries', v_n[3], 'messages', v_n[4]);
      insert into audit.audit_log (workspace_id, actor_kind, table_name, action, new_data)
      values (v_ws, 'system', 'workspace_retention_policies', 'retention_cleanup', v_counts);
      v_result := v_result || jsonb_build_object(v_ws::text, v_counts);
    end if;
  end loop;
  -- Entries without a workspace, or of one that no longer exists.
  delete from audit.audit_log a
  where a.occurred_at < now() - interval '730 days'
    and not exists (select 1 from public.workspaces w where w.id = a.workspace_id);
  perform private.end_workflow();
  return v_result;
end;
$$;

create or replace function private.nightly_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws     uuid;
  v_erased integer := 0;
begin
  for v_ws in select w.id from public.workspaces w order by w.id loop
    v_erased := v_erased + private.reapply_erasures(v_ws);
  end loop;
  return jsonb_build_object('erased_again', v_erased, 'old_records', private.purge_old_records());
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. After a restore
-- -----------------------------------------------------------------------------
-- Run by the database owner in the SQL editor, before anyone signs in again. The argument is the
-- content of the newest erasure list file. All or nothing: any problem undoes the whole call.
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
revoke all on function private.reapply_erasures(uuid, uuid[]), private.retention_cut(uuid, public.retention_category, integer),
  private.purge_old_records(), private.nightly_cleanup(), private.after_restore(jsonb) from public, anon, authenticated, service_role;

comment on table public.workspace_retention_policies is
  'Per-workspace retention in days (D15). Defaults are proposals pending legal review (legal_reviewed_at is null). Applied every night by private.purge_old_records() for notifications, ingestion_runs and audit_log; the other categories are not applied yet. YouTube API data ignores these: it is deleted 28 days after its last refresh (0016, 0018).';

-- 20:45 UTC = 02:15 in India, after the YouTube expiry of 0017.
select cron.schedule('nightly-cleanup', '45 20 * * *', 'select private.nightly_cleanup()');
