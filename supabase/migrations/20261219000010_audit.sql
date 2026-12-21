-- =============================================================================
-- 0010 · Audit log (SECURITY_PLAN.md §7)
--        audit.audit_log (append-only, not exposed), audit.log_change() trigger
--        attached to the audited tables, get_audit_log() (owner/admin with MFA),
--        log_export() (records CSV exports).
-- Retention: 24 months minimum (workspace_retention_policies 'audit_log' >= 730).
-- =============================================================================

create table audit.audit_log (
  id             bigint generated always as identity primary key,
  workspace_id   uuid,                          -- null for global events; no FK so history survives deletion
  actor_id       uuid,
  actor_kind     text not null check (actor_kind in ('user', 'edge_function', 'system')),
  table_name     text not null,
  record_id      uuid,
  action         text not null,                 -- INSERT / UPDATE / DELETE or a function name
  changed_fields text[],
  old_data       jsonb,
  new_data       jsonb,
  occurred_at    timestamptz not null default now()
);
create index audit_log_ws_time_idx on audit.audit_log (workspace_id, occurred_at desc);
create index audit_log_record_idx on audit.audit_log (table_name, record_id);
alter table audit.audit_log enable row level security;     -- no policies: only definer code touches it
revoke all on audit.audit_log from public, anon, authenticated, service_role;

create or replace function audit.actor_kind()
returns text
language sql stable
set search_path = ''
as $$
  select case
    when (select auth.uid()) is not null then 'user'
    when coalesce((select auth.jwt()) ->> 'role', '') = 'service_role' then 'edge_function'
    else 'system' end;
$$;

-- Keeps changed columns only; long text is truncated; generated search vectors skipped.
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
revoke all on function audit.log_change(), audit.actor_kind() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'workspaces', 'workspace_members', 'workspace_invitations', 'workspace_retention_policies',
    'content_sources', 'social_identities', 'companies', 'person_profiles', 'profile_evidence',
    'company_leadership_evidence', 'research_jobs', 'qualified_leads', 'integrations']
  loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function audit.log_change()', t || '_audit', t);
  end loop;
end;
$$;

-- Owners/admins (MFA) read their workspace's audit trail, newest first, paged by id.
create or replace function public.get_audit_log(p_workspace uuid, p_limit integer default 100, p_before_id bigint default null)
returns table (id bigint, actor_id uuid, actor_name text, actor_kind text, table_name text, record_id uuid,
               action text, changed_fields text[], old_data jsonb, new_data jsonb, occurred_at timestamptz)
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin(p_workspace) then
    raise exception 'Only owners and admins can read the audit log' using errcode = 'insufficient_privilege';
  end if;
  return query
  select a.id, a.actor_id, u.full_name, a.actor_kind, a.table_name, a.record_id, a.action,
         a.changed_fields, a.old_data, a.new_data, a.occurred_at
  from audit.audit_log a
  left join public.user_profiles u on u.id = a.actor_id
  where a.workspace_id = p_workspace and (p_before_id is null or a.id < p_before_id)
  order by a.id desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- Records a CSV export (SECURITY_PLAN §9: export logging). Any member may export what they can read.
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
          jsonb_build_object('row_count', p_row_count, 'filters', coalesce(p_filters, '{}'::jsonb)));
end;
$$;

revoke all on function public.get_audit_log(uuid, integer, bigint), public.log_export(uuid, text, integer, jsonb)
  from public, anon;
grant execute on function public.get_audit_log(uuid, integer, bigint), public.log_export(uuid, text, integer, jsonb)
  to authenticated;
