-- =============================================================================
-- 0004 · RLS helpers, policies and membership functions for the 0003 tables
--
-- Workspace isolation from the first table: every policy is keyed on
-- workspace membership through private.* helpers; there are no "allow all"
-- policies and `anon` receives no grants at all.
--
-- Decisions applied:
--   D1  invite-only: membership only through accept_invitation(); no public sign-up.
--   D2  roles owner > admin > analyst > reviewer > viewer; admins cannot touch owners
--       or other admins; only owners grant admin/owner.
--   D3  multi-workspace: helpers take the workspace id; create_workspace() is
--       server-side only (service_role) while there is one launch workspace.
--   D6  settings are columns of workspaces with column-level UPDATE grants.
--   D15 retention policies editable by owner/admin; audit log >= 730 days (0003 check).
--   D21 MFA: owner/admin privileges require an aal2 session (private.is_admin).
--   D24 AI daily limits + the three safety rules are owner-only (trigger).
-- Later migrations add the audit-log triggers for these tables.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Helper functions (SECURITY DEFINER so policies on workspace_members do not
--    recurse; empty search_path; executable by authenticated only)
-- -----------------------------------------------------------------------------
create or replace function private.is_member(ws uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.has_role(ws uuid, roles public.workspace_role[])
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = any (roles)
  );
$$;

create or replace function private.current_role(ws uuid)
returns public.workspace_role
language sql stable security definer
set search_path = ''
as $$
  select m.role from public.workspace_members m
  where m.workspace_id = ws and m.user_id = (select auth.uid());
$$;

-- D21: the session has completed MFA (Supabase Auth puts aal in the JWT).
create or replace function private.mfa_satisfied()
returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2';
$$;

-- Owner/admin privileges: role AND an MFA-verified session.
create or replace function private.is_admin(ws uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.has_role(ws, array['owner', 'admin']::public.workspace_role[])
     and private.mfa_satisfied();
$$;

create or replace function private.is_owner(ws uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.has_role(ws, array['owner']::public.workspace_role[])
     and private.mfa_satisfied();
$$;

-- Two users share at least one workspace (team directory visibility).
create or replace function private.shares_workspace(other_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members mine
    join public.workspace_members theirs on theirs.workspace_id = mine.workspace_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = other_user
  );
$$;

revoke all on function
  private.is_member(uuid), private.has_role(uuid, public.workspace_role[]),
  private.current_role(uuid), private.mfa_satisfied(), private.is_admin(uuid),
  private.is_owner(uuid), private.shares_workspace(uuid)
from public, anon;

grant execute on function
  private.is_member(uuid), private.has_role(uuid, public.workspace_role[]),
  private.current_role(uuid), private.mfa_satisfied(), private.is_admin(uuid),
  private.is_owner(uuid), private.shares_workspace(uuid)
to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Table privileges for `authenticated` (anon gets nothing). Column lists are
--    the only columns a client may ever write; RLS then decides which rows.
-- -----------------------------------------------------------------------------
grant select on public.user_profiles to authenticated;
grant update (full_name, avatar_path, job_title) on public.user_profiles to authenticated;

grant select on public.workspaces to authenticated;
grant update (
  name, region_focus,
  min_business_relevance_for_research, high_priority_opportunity_threshold,
  block_auto_merge_by_name, block_duplicate_crm_transfer, require_human_verification_before_crm,
  email_digest_enabled, verification_alerts_enabled,
  ai_daily_classification_limit, ai_daily_research_limit
) on public.workspaces to authenticated;

grant select on public.workspace_members to authenticated;          -- writes only via RPCs below

grant select, insert (workspace_id, email, role, expires_at) on public.workspace_invitations to authenticated;
grant update (revoked_at) on public.workspace_invitations to authenticated;

grant select on public.workspace_retention_policies to authenticated;
grant update (retention_days, legal_reviewed_at, legal_review_note) on public.workspace_retention_policies to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Policies
-- -----------------------------------------------------------------------------
-- user_profiles: yourself, or people who share a workspace with you.
create policy user_profiles_select on public.user_profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.shares_workspace(id)));

create policy user_profiles_update_self on public.user_profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- workspaces: members read; owner/admin (MFA) update settings columns.
create policy workspaces_select_member on public.workspaces
  for select to authenticated
  using ((select private.is_member(id)));

create policy workspaces_update_admin on public.workspaces
  for update to authenticated
  using ((select private.is_admin(id)))
  with check ((select private.is_admin(id)));

-- workspace_members: members see the member list of their own workspaces.
create policy workspace_members_select_member on public.workspace_members
  for select to authenticated
  using ((select private.is_member(workspace_id)));

-- workspace_invitations: owner/admin (MFA) only. Only owners may invite admins.
create policy workspace_invitations_select_admin on public.workspace_invitations
  for select to authenticated
  using ((select private.is_admin(workspace_id)));

create policy workspace_invitations_insert_admin on public.workspace_invitations
  for insert to authenticated
  with check (
    (select private.is_admin(workspace_id))
    and invited_by = (select auth.uid())
    and (role <> 'admin' or (select private.is_owner(workspace_id)))
  );

create policy workspace_invitations_revoke_admin on public.workspace_invitations
  for update to authenticated
  using ((select private.is_admin(workspace_id)) and accepted_at is null)
  with check ((select private.is_admin(workspace_id)));

-- retention: members read, owner/admin (MFA) update.
create policy retention_select_member on public.workspace_retention_policies
  for select to authenticated
  using ((select private.is_member(workspace_id)));

create policy retention_update_admin on public.workspace_retention_policies
  for update to authenticated
  using ((select private.is_admin(workspace_id)))
  with check ((select private.is_admin(workspace_id)));

-- -----------------------------------------------------------------------------
-- 4. Business-rule triggers
-- -----------------------------------------------------------------------------
-- D24 + safety rules: AI limits and the three CRM/merge safety rules are owner-only.
-- Applies to client sessions only; service_role / migrations are trusted.
create or replace function private.guard_workspace_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'authenticated' then
    return new;
  end if;
  if (new.ai_daily_classification_limit, new.ai_daily_research_limit,
      new.block_auto_merge_by_name, new.block_duplicate_crm_transfer,
      new.require_human_verification_before_crm)
     is distinct from
     (old.ai_daily_classification_limit, old.ai_daily_research_limit,
      old.block_auto_merge_by_name, old.block_duplicate_crm_transfer,
      old.require_human_verification_before_crm)
     and not private.is_owner(new.id) then
    raise exception 'Only a workspace owner can change AI limits or safety rules'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger workspaces_guard_settings
  before update on public.workspaces
  for each row execute function private.guard_workspace_settings();

-- Record who changed a retention policy.
create or replace function private.stamp_retention_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_by := coalesce((select auth.uid()), new.updated_by);
  return new;
end;
$$;

create trigger retention_stamp_updated_by
  before update on public.workspace_retention_policies
  for each row execute function private.stamp_retention_update();

-- -----------------------------------------------------------------------------
-- 5. Membership functions (the ONLY way to change workspace_members)
-- -----------------------------------------------------------------------------

-- Server-side bootstrap (D3): create a workspace with an owner. service_role only.
create or replace function public.create_workspace(p_name text, p_slug text, p_owner uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.user_profiles where id = p_owner) then
    raise exception 'Owner % has no user profile', p_owner using errcode = 'foreign_key_violation';
  end if;
  insert into public.workspaces (name, slug, created_by)
  values (p_name, p_slug, p_owner)
  returning id into v_id;
  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_id, p_owner, 'owner');
  return v_id;
end;
$$;

-- D1: accept an invitation addressed to the signed-in user's confirmed email.
create or replace function public.accept_invitation(p_invitation_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text;
  v_inv   public.workspace_invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

  select * into v_inv
  from public.workspace_invitations i
  where i.id = p_invitation_id
  for update;

  -- One generic error for every failure so invitation ids cannot be probed.
  if v_inv.id is null
     or v_email is null
     or lower(v_inv.email::text) <> lower(v_email)
     or v_inv.accepted_at is not null
     or v_inv.revoked_at is not null
     or v_inv.expires_at <= now() then
    raise exception 'Invitation is not valid for this account' using errcode = 'insufficient_privilege';
  end if;

  insert into public.workspace_members (workspace_id, user_id, role, invited_by)
  values (v_inv.workspace_id, v_uid, v_inv.role, v_inv.invited_by)
  on conflict (workspace_id, user_id) do nothing;   -- already a member: keep existing role

  update public.workspace_invitations
  set accepted_at = now(), accepted_by = v_uid
  where id = v_inv.id;

  return v_inv.workspace_id;
end;
$$;

-- D2: change a member's role.
--   owners (MFA): any role, any member (last-owner trigger still applies)
--   admins (MFA): only between analyst/reviewer/viewer, never on owners/admins, never themselves
create or replace function public.set_member_role(p_workspace uuid, p_user uuid, p_role public.workspace_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.workspace_role;
begin
  if not private.is_admin(p_workspace) then
    raise exception 'Owner or admin with MFA required' using errcode = 'insufficient_privilege';
  end if;

  select role into v_target from public.workspace_members
  where workspace_id = p_workspace and user_id = p_user
  for update;
  if v_target is null then
    raise exception 'Not a member of this workspace' using errcode = 'no_data_found';
  end if;

  if not private.is_owner(p_workspace) and (
       p_user = (select auth.uid())
       or v_target in ('owner', 'admin')
       or p_role in ('owner', 'admin')) then
    raise exception 'Only an owner can change owner or admin roles' using errcode = 'insufficient_privilege';
  end if;

  update public.workspace_members set role = p_role
  where workspace_id = p_workspace and user_id = p_user;
end;
$$;

-- Remove a member (same authority rules as set_member_role).
create or replace function public.remove_member(p_workspace uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.workspace_role;
begin
  if not private.is_admin(p_workspace) then
    raise exception 'Owner or admin with MFA required' using errcode = 'insufficient_privilege';
  end if;

  select role into v_target from public.workspace_members
  where workspace_id = p_workspace and user_id = p_user;
  if v_target is null then
    raise exception 'Not a member of this workspace' using errcode = 'no_data_found';
  end if;

  if not private.is_owner(p_workspace) and (p_user = (select auth.uid()) or v_target in ('owner', 'admin')) then
    raise exception 'Only an owner can remove owners or admins' using errcode = 'insufficient_privilege';
  end if;

  delete from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
end;
$$;

-- Leave a workspace yourself (blocked for the last owner by the 0003 trigger).
create or replace function public.leave_workspace(p_workspace uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.workspace_members
  where workspace_id = p_workspace and user_id = (select auth.uid());
  if not found then
    raise exception 'Not a member of this workspace' using errcode = 'no_data_found';
  end if;
end;
$$;

-- Team list for Settings / lead assignment (replaces TEAM_MEMBERS).
-- Email addresses are returned to owners/admins only.
create or replace function public.list_workspace_members(p_workspace uuid)
returns table (
  user_id uuid, full_name text, avatar_path text, job_title text,
  role public.workspace_role, email text, joined_at timestamptz
)
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_show_email boolean := private.is_admin(p_workspace);
begin
  if not private.is_member(p_workspace) then
    raise exception 'Not a member of this workspace' using errcode = 'insufficient_privilege';
  end if;
  return query
    select m.user_id, p.full_name, p.avatar_path, p.job_title, m.role,
           case when v_show_email then u.email::text end,
           m.created_at
    from public.workspace_members m
    join public.user_profiles p on p.id = m.user_id
    join auth.users u on u.id = m.user_id
    where m.workspace_id = p_workspace
    order by m.role, p.full_name;
end;
$$;

-- Workspaces of the signed-in user (workspace switcher in AppShell).
create or replace function public.my_workspaces()
returns table (workspace_id uuid, name text, slug text, role public.workspace_role, is_demo boolean)
language sql stable
security definer
set search_path = ''
as $$
  select w.id, w.name, w.slug::text, m.role, w.is_demo
  from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id
  where m.user_id = (select auth.uid())
  order by w.name;
$$;

-- Pending invitations addressed to the signed-in user's confirmed email (invite landing page).
create or replace function public.my_pending_invitations()
returns table (invitation_id uuid, workspace_id uuid, workspace_name text, role public.workspace_role, expires_at timestamptz)
language sql stable
security definer
set search_path = ''
as $$
  select i.id, i.workspace_id, w.name, i.role, i.expires_at
  from public.workspace_invitations i
  join public.workspaces w on w.id = i.workspace_id
  join auth.users u on u.id = (select auth.uid()) and u.email_confirmed_at is not null
  where lower(i.email::text) = lower(u.email)
    and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
  order by i.created_at;
$$;

revoke all on function
  public.create_workspace(text, text, uuid),
  public.accept_invitation(uuid),
  public.set_member_role(uuid, uuid, public.workspace_role),
  public.remove_member(uuid, uuid),
  public.leave_workspace(uuid),
  public.list_workspace_members(uuid),
  public.my_workspaces(),
  public.my_pending_invitations()
from public, anon;

grant execute on function public.create_workspace(text, text, uuid) to service_role;

grant execute on function
  public.accept_invitation(uuid),
  public.set_member_role(uuid, uuid, public.workspace_role),
  public.remove_member(uuid, uuid),
  public.leave_workspace(uuid),
  public.list_workspace_members(uuid),
  public.my_workspaces(),
  public.my_pending_invitations()
to authenticated;
