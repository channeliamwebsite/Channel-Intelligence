-- =============================================================================
-- 0008 · Leads and verification history
--        qualified_leads, lead_notes, verification_events (append-only)
--
-- Business rules enforced here (independent of any client or Edge Function):
--   * Leads require human verification: a lead can be Qualified / Contacted /
--     Interested / Converted, or approved for / synced to the CRM, only while its
--     person profile is human_verified. If a profile loses that status, its leads
--     are moved back automatically (trigger on person_profiles).
--   * Lead scores are never stored on the lead: views read the profile's values.
--   * CRM approval columns change only inside approve_lead_for_crm /
--     link_lead_to_crm_contact, by the signed-in approver.
--   * One CRM contact can be linked to only one lead per workspace (duplicates).
--   * The two "never" safety rules are fixed on: human verification before CRM,
--     and no automatic merging by name.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Safety rules that may not be switched off (user decision 2026-12-19)
-- -----------------------------------------------------------------------------
alter table public.workspaces
  add constraint workspaces_human_verification_required check (require_human_verification_before_crm),
  add constraint workspaces_no_auto_merge_by_name check (block_auto_merge_by_name);

-- -----------------------------------------------------------------------------
-- 1. qualified_leads
-- -----------------------------------------------------------------------------
create table public.qualified_leads (
  id                   uuid primary key default gen_random_uuid(),
  workspace_id         uuid not null references public.workspaces(id) on delete cascade,
  person_profile_id    uuid not null,
  priority             public.lead_priority not null,
  status               public.lead_status not null default 'New',
  crm_sync_status      public.crm_sync_status not null default 'Not Synced',
  crm_external_id      text check (length(crm_external_id) between 1 and 200),
  crm_approved_by      uuid references public.user_profiles(id) on delete set null,
  crm_approved_at      timestamptz,
  crm_duplicate_reason text check (length(crm_duplicate_reason) <= 2000),
  assigned_to          uuid references public.user_profiles(id) on delete set null,
  suggested_track      text not null check (length(suggested_track) between 1 and 500),
  created_by           uuid default auth.uid() references public.user_profiles(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, person_profile_id),                   -- one lead per person
  foreign key (workspace_id, person_profile_id)
    references public.person_profiles (workspace_id, id) on delete restrict,
  constraint qualified_leads_approved_has_time check (
    crm_sync_status not in ('Approved for CRM', 'Synced') or crm_approved_at is not null),
  constraint qualified_leads_synced_has_id check (crm_sync_status <> 'Synced' or crm_external_id is not null)
);
-- A CRM contact belongs to one lead only (duplicate-transfer guard).
create unique index qualified_leads_ws_crm_id_key on public.qualified_leads (workspace_id, crm_external_id)
  where crm_external_id is not null and crm_sync_status in ('Approved for CRM', 'Synced');
create index qualified_leads_ws_status_idx on public.qualified_leads (workspace_id, status);
create index qualified_leads_ws_priority_idx on public.qualified_leads (workspace_id, priority);
create index qualified_leads_ws_crm_idx on public.qualified_leads (workspace_id, crm_sync_status);
create index qualified_leads_ws_assigned_idx on public.qualified_leads (workspace_id, assigned_to);
create index qualified_leads_assigned_idx on public.qualified_leads (assigned_to);
create index qualified_leads_approved_by_idx on public.qualified_leads (crm_approved_by);
create index qualified_leads_created_by_idx on public.qualified_leads (created_by);
create trigger qualified_leads_updated_at before update on public.qualified_leads
  for each row execute function private.set_updated_at();

create or replace function private.guard_lead()
returns trigger
language plpgsql
security definer          -- reads the profile and membership regardless of the caller's RLS
set search_path = ''
as $$
declare
  v_verified boolean;
begin
  select p.verification_status = 'human_verified' into v_verified
  from public.person_profiles p
  where p.workspace_id = new.workspace_id and p.id = new.person_profile_id;

  -- Leads require human verification.
  if new.status in ('Qualified', 'Contacted', 'Interested', 'Converted')
     and (tg_op = 'INSERT' or old.status is distinct from new.status or old.person_profile_id is distinct from new.person_profile_id)
     and not coalesce(v_verified, false) then
    raise exception 'Lead status % requires a human-verified profile', new.status using errcode = 'check_violation';
  end if;
  if new.crm_sync_status in ('Approved for CRM', 'Synced')
     and (tg_op = 'INSERT' or old.crm_sync_status is distinct from new.crm_sync_status)
     and not coalesce(v_verified, false) then
    raise exception 'CRM transfer requires a human-verified profile' using errcode = 'check_violation';
  end if;

  -- CRM approval is a human workflow; the approver is always the signed-in user.
  if (tg_op = 'INSERT' and (new.crm_approved_by is not null or new.crm_approved_at is not null
                            or new.crm_sync_status in ('Approved for CRM', 'Synced')))
     or (tg_op = 'UPDATE' and (new.crm_approved_by is distinct from old.crm_approved_by and new.crm_approved_by is not null
                               or new.crm_approved_at is distinct from old.crm_approved_at and new.crm_approved_at is not null
                               or (new.crm_sync_status = 'Approved for CRM' and old.crm_sync_status <> 'Approved for CRM'))) then
    if not (private.in_workflow(array['approve_lead_for_crm', 'link_lead_to_crm_contact'])
            and (select auth.uid()) is not null
            and new.crm_approved_by = (select auth.uid())) then
      raise exception 'CRM approval only through approve_lead_for_crm / link_lead_to_crm_contact'
        using errcode = 'insufficient_privilege';
    end if;
  end if;
  -- Synced only after an approval (the CRM worker may confirm, never approve).
  if new.crm_sync_status = 'Synced' and new.crm_approved_by is null
     and (tg_op = 'INSERT' or old.crm_sync_status is distinct from 'Synced') then
    raise exception 'A lead must be approved before it is synced' using errcode = 'check_violation';
  end if;

  -- The assignee must be a member of the lead's workspace.
  if new.assigned_to is not null
     and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to)
     and not exists (select 1 from public.workspace_members m
                     where m.workspace_id = new.workspace_id and m.user_id = new.assigned_to) then
    raise exception 'Lead can only be assigned to a workspace member' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger qualified_leads_guard before insert or update on public.qualified_leads
  for each row execute function private.guard_lead();
revoke all on function private.guard_lead() from public, anon, authenticated;

alter table public.qualified_leads enable row level security;
grant select on public.qualified_leads to authenticated;
grant update (priority, status, assigned_to, suggested_track) on public.qualified_leads to authenticated;
grant delete on public.qualified_leads to authenticated;
create policy qualified_leads_select on public.qualified_leads for select to authenticated
  using ((select private.is_member(workspace_id)));
create policy qualified_leads_update on public.qualified_leads for update to authenticated
  using ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[])))
  with check ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[])));
create policy qualified_leads_delete on public.qualified_leads for delete to authenticated
  using ((select private.is_admin(workspace_id)));
-- INSERT only through create_or_get_lead() (0012).

-- -----------------------------------------------------------------------------
-- 2. lead_notes
-- -----------------------------------------------------------------------------
create table public.lead_notes (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  lead_id      uuid not null,
  author_id    uuid default auth.uid() references public.user_profiles(id) on delete set null,  -- null = system note
  content      text not null check (length(btrim(content)) between 1 and 5000),
  created_at   timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, lead_id)
    references public.qualified_leads (workspace_id, id) on delete cascade
);
create index lead_notes_lead_idx on public.lead_notes (workspace_id, lead_id, created_at desc);
create index lead_notes_author_idx on public.lead_notes (author_id);
create trigger lead_notes_no_update before update on public.lead_notes
  for each row execute function private.append_only();

alter table public.lead_notes enable row level security;
grant select, delete on public.lead_notes to authenticated;
grant insert (workspace_id, lead_id, content) on public.lead_notes to authenticated;   -- author = auth.uid() by default
create policy lead_notes_select on public.lead_notes for select to authenticated
  using ((select private.is_member(workspace_id)));
create policy lead_notes_insert on public.lead_notes for insert to authenticated
  with check ((select private.can_act(workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[]))
              and author_id = (select auth.uid()));
create policy lead_notes_delete on public.lead_notes for delete to authenticated
  using ((author_id = (select auth.uid())
          and (select private.can_act(workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[])))
         or (select private.is_admin(workspace_id)));

-- -----------------------------------------------------------------------------
-- 3. verification_events (VerificationLogEntry; append-only domain history)
-- -----------------------------------------------------------------------------
create table public.verification_events (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces(id) on delete cascade,
  person_profile_id uuid not null,
  action            public.verification_action not null,
  previous_status   public.verification_status not null,
  new_status        public.verification_status not null,
  reviewer_id       uuid references public.user_profiles(id) on delete set null,   -- null only after account deletion
  note              text not null check (length(note) between 1 and 5000),
  changed_fields    text[],
  created_at        timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, person_profile_id)
    references public.person_profiles (workspace_id, id) on delete cascade,
  constraint verification_events_edit_fields check (action <> 'Edited' or cardinality(changed_fields) > 0)
);
create index verification_events_ws_created_idx on public.verification_events (workspace_id, created_at desc);
create index verification_events_ws_profile_idx on public.verification_events (workspace_id, person_profile_id, created_at desc);
create index verification_events_reviewer_idx on public.verification_events (reviewer_id);
create trigger verification_events_append_only before update or delete on public.verification_events
  for each row execute function private.append_only();

alter table public.verification_events enable row level security;
grant select on public.verification_events to authenticated;   -- written by triggers / RPCs only
create policy verification_events_select on public.verification_events for select to authenticated
  using ((select private.is_member(workspace_id)));

-- -----------------------------------------------------------------------------
-- 4. Profile triggers that need the tables above
-- -----------------------------------------------------------------------------
-- Direct edits of profile fields by a member are logged as "Edited" (matches the
-- demo's updateProfile). Changes made inside workflow functions log themselves.
create or replace function private.log_profile_edit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fields text[] := array[]::text[];
begin
  if (select auth.uid()) is null or coalesce(current_setting('channeliam.workflow', true), '') <> '' then
    return null;
  end if;
  if new.full_name             is distinct from old.full_name             then v_fields := array_append(v_fields, 'full_name'); end if;
  if new.primary_handle        is distinct from old.primary_handle        then v_fields := array_append(v_fields, 'primary_handle'); end if;
  if new.designation           is distinct from old.designation           then v_fields := array_append(v_fields, 'designation'); end if;
  if new.professional_category is distinct from old.professional_category then v_fields := array_append(v_fields, 'professional_category'); end if;
  if new.company_id            is distinct from old.company_id            then v_fields := array_append(v_fields, 'company_id'); end if;
  if new.company_name_unlinked is distinct from old.company_name_unlinked then v_fields := array_append(v_fields, 'company_name_unlinked'); end if;
  if new.industry              is distinct from old.industry              then v_fields := array_append(v_fields, 'industry'); end if;
  if new.location              is distinct from old.location              then v_fields := array_append(v_fields, 'location'); end if;
  if new.website               is distinct from old.website               then v_fields := array_append(v_fields, 'website'); end if;
  if new.is_business_relevant  is distinct from old.is_business_relevant  then v_fields := array_append(v_fields, 'is_business_relevant'); end if;
  if new.recommended_priority  is distinct from old.recommended_priority  then v_fields := array_append(v_fields, 'recommended_priority'); end if;
  if cardinality(v_fields) = 0 then
    return null;
  end if;
  insert into public.verification_events
    (workspace_id, person_profile_id, action, previous_status, new_status, reviewer_id, note, changed_fields)
  values
    (new.workspace_id, new.id, 'Edited', old.verification_status, new.verification_status, (select auth.uid()),
     'Updated profile fields (' || array_to_string(v_fields, ', ') || ').', v_fields);
  return null;
end;
$$;
create trigger person_profiles_log_edit after update on public.person_profiles
  for each row execute function private.log_profile_edit();
revoke all on function private.log_profile_edit() from public, anon, authenticated;

-- Leads require human verification at all times: when a profile stops being
-- human_verified (review, new research, pipeline), its leads step back.
create or replace function private.sync_leads_on_profile_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev text := coalesce(current_setting('channeliam.workflow', true), '');
begin
  if old.verification_status = 'human_verified' and new.verification_status <> 'human_verified' then
    perform set_config('channeliam.workflow', 'profile_status_sync', true);
    update public.qualified_leads l
    set status = case when new.verification_status = 'rejected' then 'Rejected'::public.lead_status
                      else 'Awaiting Verification'::public.lead_status end
    where l.workspace_id = new.workspace_id and l.person_profile_id = new.id
      and l.status in ('Qualified', 'Contacted', 'Interested', 'Converted');
    update public.qualified_leads l
    set crm_sync_status = 'Pending Approval', crm_approved_by = null, crm_approved_at = null
    where l.workspace_id = new.workspace_id and l.person_profile_id = new.id
      and l.crm_sync_status = 'Approved for CRM';
    perform set_config('channeliam.workflow', v_prev, true);
  elsif new.verification_status = 'rejected' and old.verification_status <> 'rejected' then
    update public.qualified_leads l
    set status = 'Rejected'
    where l.workspace_id = new.workspace_id and l.person_profile_id = new.id and l.status <> 'Rejected';
  end if;
  return null;
end;
$$;
create trigger person_profiles_sync_leads after update of verification_status on public.person_profiles
  for each row execute function private.sync_leads_on_profile_status();
revoke all on function private.sync_leads_on_profile_status() from public, anon, authenticated;
