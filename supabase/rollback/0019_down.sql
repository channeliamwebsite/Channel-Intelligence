-- Reverses migration 0019 by hand. NOT run by any tool. Run it before 0018_down.sql.
-- Afterwards nothing removes old notifications, jobs and log entries, and a restored backup can bring
-- erased people back. Records already deleted, and export search texts already removed, do not return.
-- Then tell the CLI:  npx supabase migration repair --remote --status reverted 20261224000019
-- Function bodies below are those of 0010 and 0018.
set client_encoding = 'UTF8';
begin;
select cron.unschedule('nightly-cleanup');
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
  v_replies    integer;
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
  v_replies integer;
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
  v_replies := private.delete_replies_to(v_i.workspace_id, array[v_i.id]);
  if v_replies > 0 then
    v_counts := v_counts || jsonb_build_object('replies', v_replies);
  end if;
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

drop function private.after_restore(jsonb), private.nightly_cleanup(), private.purge_old_records(),
  private.reapply_erasures(uuid, uuid[]), private.retention_cut(uuid, public.retention_category, integer),
  public.get_erasure_list(uuid), private.erase_profile_data(uuid), private.erase_identity_data(uuid), private.filter_names(jsonb);
comment on table public.workspace_retention_policies is
  'Per-workspace retention in days (D15). Defaults are proposals pending legal review (legal_reviewed_at is null). YouTube API data ignores these: it is deleted 28 days after its last refresh (0016).';
commit;
