-- =============================================================================
-- 0012 · Workflow functions (the only way to change workflow state)
--
-- Every function follows SECURITY_PLAN.md §5:
--   SECURITY DEFINER, search_path = '', fully-qualified names; resolves the target
--   row's workspace first; one generic "not found" for missing rows and rows of
--   workspaces the caller is not in; role check via private.can_act (owner/admin
--   need MFA); actor is always auth.uid(); inputs validated; rows locked
--   (FOR UPDATE) to prevent double decisions; EXECUTE for authenticated only.
--   private.begin_workflow() marks the transaction so the guard triggers in
--   0005–0008 accept the change; audit rows record the function name as action.
--
-- Business rules implemented here:
--   * AI cannot verify (functions require a signed-in user; triggers block others)
--   * analysts never review profiles or evidence they supplied (D2)
--   * leads need human verification; CRM approval needs a verified profile
--   * identities are linked to people only by an explicit human decision
--   * one active research job per profile, within the workspace's daily AI limit
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Internal helpers
-- -----------------------------------------------------------------------------
create or replace function private.assert_member(ws uuid, what text)
returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if ws is null or not private.is_member(ws) then
    raise exception '% not found', what using errcode = 'no_data_found';
  end if;
end;
$$;

create or replace function private.assert_can(ws uuid, roles public.workspace_role[], what text)
returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if not private.can_act(ws, roles) then
    raise exception 'Your role cannot %', what using errcode = 'insufficient_privilege',
      hint = 'Owners and admins need a two-step-verified session.';
  end if;
end;
$$;

create or replace function private.actor_name()
returns text
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select u.full_name from public.user_profiles u where u.id = (select auth.uid())), 'A team member');
$$;

-- Same rule as the demo's derivePriority().
create or replace function private.derive_priority(p_prof integer, p_opp integer)
returns public.lead_priority
language sql immutable
set search_path = ''
as $$
  select case
    when p_opp >= 85 and p_prof >= 85 then 'A'
    when p_opp >= 72 or p_prof >= 78 then 'B'
    when p_opp >= 50 then 'C'
    else 'D' end::public.lead_priority;
$$;

-- Queue research for a profile: returns the active job (existing or new).
-- Enforces one active job per profile and the workspace's daily research limit (D24).
create or replace function private.enqueue_research(p_ws uuid, p_profile uuid, p_trigger_comment uuid, p_message text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job      uuid;
  v_limit    integer;
  v_today    integer;
  v_identity uuid;
  v_comment  uuid := p_trigger_comment;
  v_relevant boolean;
begin
  -- Serialise enqueues for this profile so concurrent calls see each other.
  perform 1 from public.person_profiles p where p.workspace_id = p_ws and p.id = p_profile for update;

  select j.id into v_job from public.research_jobs j
  where j.workspace_id = p_ws and j.person_profile_id = p_profile
    and j.status in ('Research pending', 'Research running');
  if v_job is not null then
    return v_job;                                    -- one active job per profile
  end if;

  select w.ai_daily_research_limit into v_limit from public.workspaces w where w.id = p_ws;
  select count(*) into v_today from public.research_jobs j
  where j.workspace_id = p_ws and j.created_at >= date_trunc('day', now());
  if v_today >= v_limit then
    raise exception 'Daily research limit (%) reached for this workspace', v_limit using errcode = 'program_limit_exceeded';
  end if;

  select i.id into v_identity from public.social_identities i
  where i.workspace_id = p_ws and i.person_profile_id = p_profile order by i.created_at limit 1;
  if v_comment is not null and not exists (select 1 from public.comments c where c.workspace_id = p_ws and c.id = v_comment) then
    raise exception 'Comment not found' using errcode = 'no_data_found';
  end if;
  if v_comment is null then
    select c.id into v_comment from public.comments c
    join public.social_identities i on i.workspace_id = c.workspace_id and i.id = c.social_identity_id
    where c.workspace_id = p_ws and i.person_profile_id = p_profile
    order by c.published_at desc limit 1;
  end if;
  select p.is_business_relevant into v_relevant from public.person_profiles p where p.workspace_id = p_ws and p.id = p_profile;

  insert into public.research_jobs (workspace_id, person_profile_id, social_identity_id, trigger_comment_id, status,
                                    current_stage, business_relevance_passed, requested_by)
  values (p_ws, p_profile, v_identity, v_comment, 'Research pending', 'Profile research', coalesce(v_relevant, false),
          (select auth.uid()))
  returning id into v_job;
  insert into public.research_job_events (workspace_id, research_job_id, stage, status, message, actor_id)
  values (p_ws, v_job, 'Profile research', 'Research pending', p_message, (select auth.uid()));
  return v_job;
end;
$$;

revoke all on function private.assert_member(uuid, text), private.assert_can(uuid, public.workspace_role[], text),
  private.actor_name(), private.derive_priority(integer, integer),
  private.enqueue_research(uuid, uuid, uuid, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. Verification
-- -----------------------------------------------------------------------------
-- Approve / reject / mark uncertain / request research for a profile.
create or replace function public.review_profile(p_profile uuid, p_action public.verification_action, p_note text default null)
returns public.verification_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_p    public.person_profiles%rowtype;
  v_role public.workspace_role;
  v_next public.verification_status;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v_p from public.person_profiles where id = p_profile for update;
  perform private.assert_member(v_p.workspace_id, 'Profile');
  perform private.assert_can(v_p.workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[],
                             'verify profiles');
  if p_action = 'Edited' then
    raise exception 'Edit profile fields directly; edits are logged automatically' using errcode = 'invalid_parameter_value';
  end if;
  if length(v_note) > 5000 then
    raise exception 'Note is too long' using errcode = 'string_data_right_truncation';
  end if;

  -- D2 separation of duties: analysts never decide on profiles whose evidence they supplied.
  v_role := private.current_role(v_p.workspace_id);
  if v_role = 'analyst' and p_action in ('Approved', 'Rejected', 'Marked Uncertain') and exists (
       select 1 from public.profile_evidence e
       where e.workspace_id = v_p.workspace_id and e.person_profile_id = v_p.id and e.created_by = v_uid) then
    raise exception 'Analysts cannot review a profile that includes evidence they supplied'
      using errcode = 'insufficient_privilege', hint = 'Ask a reviewer, admin or owner to review it.';
  end if;

  perform private.begin_workflow('review_profile');
  v_next := case p_action
    when 'Approved'           then 'human_verified'
    when 'Rejected'           then 'rejected'
    when 'Marked Uncertain'   then 'uncertain'
    when 'Requested Research' then 'awaiting_review' end;

  if p_action = 'Approved' then
    update public.person_profiles
    set verification_status = 'human_verified', verified_by = v_uid, verified_at = now()
    where id = v_p.id;
    -- The reviewer's approval covers the evidence awaiting review (provenance/origin is kept).
    update public.profile_evidence
    set verification_status = 'human_verified', reviewed_by = v_uid, reviewed_at = now()
    where workspace_id = v_p.workspace_id and person_profile_id = v_p.id and verification_status = 'awaiting_review';
    update public.qualified_leads
    set status = 'Qualified'
    where workspace_id = v_p.workspace_id and person_profile_id = v_p.id and status in ('New', 'Awaiting Verification');
  elsif p_action = 'Rejected' then
    update public.person_profiles
    set verification_status = 'rejected', is_business_relevant = false, verified_by = null, verified_at = null
    where id = v_p.id;                                -- leads follow via trigger (-> Rejected)
  elsif p_action = 'Marked Uncertain' then
    update public.person_profiles set verification_status = 'uncertain', verified_by = null, verified_at = null
    where id = v_p.id;
  else  -- Requested Research
    update public.person_profiles set verification_status = 'awaiting_review', verified_by = null, verified_at = null
    where id = v_p.id;
    perform private.enqueue_research(v_p.workspace_id, v_p.id, null,
      'Additional research requested from Verification Queue by ' || private.actor_name() || '.');
  end if;

  insert into public.verification_events (workspace_id, person_profile_id, action, previous_status, new_status, reviewer_id, note)
  values (v_p.workspace_id, v_p.id, p_action, v_p.verification_status, v_next, v_uid,
          coalesce(v_note, 'Reviewer executed "' || p_action || '" for ' || v_p.full_name || '.'));

  perform private.notify_members(v_p.workspace_id, 'verification',
    'Profile ' || lower(p_action::text) || ': ' || v_p.full_name,
    'Verification status updated to ' || replace(v_next::text, '_', ' ') || ' by ' || private.actor_name() || '.',
    '/profiles/' || v_p.id, 'person_profile', v_p.id, null, v_uid);
  perform private.end_workflow();
  return v_next;
end;
$$;

-- Review one evidence item.
create or replace function public.verify_evidence(p_evidence uuid, p_status public.verification_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_e   public.profile_evidence%rowtype;
begin
  select * into v_e from public.profile_evidence where id = p_evidence for update;
  perform private.assert_member(v_e.workspace_id, 'Evidence');
  perform private.assert_can(v_e.workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[],
                             'verify evidence');
  if p_status not in ('human_verified', 'rejected', 'uncertain') then
    raise exception 'Evidence can be verified, rejected or marked uncertain' using errcode = 'invalid_parameter_value';
  end if;
  if private.current_role(v_e.workspace_id) = 'analyst' and v_e.created_by = v_uid then
    raise exception 'Analysts cannot verify evidence they supplied' using errcode = 'insufficient_privilege',
      hint = 'Ask a reviewer, admin or owner to verify it.';
  end if;

  perform private.begin_workflow('verify_evidence');
  update public.profile_evidence
  set verification_status = p_status, reviewed_by = v_uid, reviewed_at = now()
  where id = v_e.id;
  perform private.end_workflow();
end;
$$;

-- Review a company leadership claim.
create or replace function public.verify_leadership_evidence(p_evidence uuid, p_status public.verification_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.company_leadership_evidence%rowtype;
begin
  select * into v_e from public.company_leadership_evidence where id = p_evidence for update;
  perform private.assert_member(v_e.workspace_id, 'Evidence');
  perform private.assert_can(v_e.workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[],
                             'verify evidence');
  if p_status not in ('human_verified', 'rejected', 'uncertain') then
    raise exception 'Evidence can be verified, rejected or marked uncertain' using errcode = 'invalid_parameter_value';
  end if;
  perform private.begin_workflow('verify_leadership_evidence');
  update public.company_leadership_evidence
  set verification_status = p_status, reviewed_by = (select auth.uid()), reviewed_at = now()
  where id = v_e.id;
  perform private.end_workflow();
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Identity resolution (never automatic: a person decides)
-- -----------------------------------------------------------------------------
create or replace function public.link_social_identity(p_identity uuid, p_profile uuid,
  p_mode public.identity_match_status default 'Manually linked', p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_i   public.social_identities%rowtype;
  v_p   public.person_profiles%rowtype;
begin
  select * into v_i from public.social_identities where id = p_identity for update;
  perform private.assert_member(v_i.workspace_id, 'Social identity');
  perform private.assert_can(v_i.workspace_id, array['owner', 'admin', 'analyst']::public.workspace_role[],
                             'link social identities');
  select * into v_p from public.person_profiles where workspace_id = v_i.workspace_id and id = p_profile;
  if v_p.id is null then
    raise exception 'Profile not found' using errcode = 'no_data_found';   -- includes other workspaces
  end if;
  if p_mode not in ('Confirmed', 'Manually linked') then
    raise exception 'Mode must be Confirmed or Manually linked' using errcode = 'invalid_parameter_value';
  end if;
  if length(p_note) > 2000 then
    raise exception 'Note is too long' using errcode = 'string_data_right_truncation';
  end if;

  perform private.begin_workflow('link_social_identity');
  update public.social_identities
  set person_profile_id = v_p.id, candidate_profile_id = null, match_status = p_mode,
      match_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''),
                            p_mode || ' by ' || private.actor_name() || ' after reviewing platform profile evidence.'),
      matched_by = v_uid, matched_at = now()
  where id = v_i.id;
  perform private.notify_members(v_i.workspace_id, 'identity', 'Social identity ' || lower(p_mode::text),
    v_i.platform || ' account ' || v_i.username || ' linked to ' || v_p.full_name || '.',
    '/profiles/' || v_p.id, 'social_identity', v_i.id, null, v_uid);
  perform private.end_workflow();
end;
$$;

create or replace function public.unlink_social_identity(p_identity uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.social_identities%rowtype;
begin
  select * into v_i from public.social_identities where id = p_identity for update;
  perform private.assert_member(v_i.workspace_id, 'Social identity');
  perform private.assert_can(v_i.workspace_id, array['owner', 'admin', 'analyst']::public.workspace_role[],
                             'unlink social identities');
  if length(p_reason) > 2000 then
    raise exception 'Reason is too long' using errcode = 'string_data_right_truncation';
  end if;
  perform private.begin_workflow('unlink_social_identity');
  update public.social_identities
  set person_profile_id = null, candidate_profile_id = null, match_status = 'Unmatched',
      match_note = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Unlinked by ' || private.actor_name() || ' — kept independent.'),
      matched_by = (select auth.uid()), matched_at = now()
  where id = v_i.id;
  perform private.end_workflow();
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Comments
-- -----------------------------------------------------------------------------
create or replace function public.set_comment_relevance(p_comment uuid, p_relevant boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.comments%rowtype;
begin
  select * into v_c from public.comments where id = p_comment for update;
  perform private.assert_member(v_c.workspace_id, 'Comment');
  perform private.assert_can(v_c.workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[],
                             'change comment relevance');
  if p_relevant is null then
    raise exception 'Relevance must be true or false' using errcode = 'invalid_parameter_value';
  end if;
  if v_c.processing_status = 'Pending Classification' then
    raise exception 'This comment has not been classified yet' using errcode = 'object_not_in_prerequisite_state';
  end if;
  perform private.begin_workflow('set_comment_relevance');
  update public.comments
  set is_business_relevant = p_relevant,
      processing_status = case when p_relevant then 'Reviewed' else 'Filtered Out' end::public.processing_status,
      business_intent = case when not p_relevant then 'None'
                             when business_intent = 'None' then 'Medium'
                             else business_intent end::public.intent_level,
      relevance_overridden_by = (select auth.uid()), relevance_overridden_at = now()
  where id = v_c.id;
  perform private.end_workflow();
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Leads and CRM
-- -----------------------------------------------------------------------------
-- Idempotent: one lead per person. New leads are Qualified only if the profile is human-verified.
create or replace function public.create_or_get_lead(p_profile uuid, p_suggested_track text default null)
returns table (lead_id uuid, created boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_p    public.person_profiles%rowtype;
  v_lead uuid;
  v_prio public.lead_priority;
begin
  select * into v_p from public.person_profiles where id = p_profile for update;
  perform private.assert_member(v_p.workspace_id, 'Profile');
  perform private.assert_can(v_p.workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[],
                             'create leads');

  select l.id into v_lead from public.qualified_leads l where l.workspace_id = v_p.workspace_id and l.person_profile_id = v_p.id;
  if v_lead is not null then
    return query select v_lead, false;
    return;
  end if;
  if v_p.verification_status = 'rejected' then
    raise exception 'A rejected profile cannot become a lead' using errcode = 'check_violation';
  end if;
  if length(p_suggested_track) > 500 then
    raise exception 'Suggested track is too long' using errcode = 'string_data_right_truncation';
  end if;

  perform private.begin_workflow('create_or_get_lead');
  v_prio := private.derive_priority(v_p.professional_score, v_p.opportunity_score);
  insert into public.qualified_leads (workspace_id, person_profile_id, priority, status, assigned_to, suggested_track, created_by)
  values (v_p.workspace_id, v_p.id, v_prio,
          case when v_p.verification_status = 'human_verified' then 'Qualified' else 'Awaiting Verification' end::public.lead_status,
          v_uid,
          coalesce(nullif(btrim(coalesce(p_suggested_track, '')), ''),
                   nullif(v_p.intelligence_summary ->> 'recommendedFollowUp', ''), 'Business Intelligence Follow-Up'),
          v_uid)
  returning id into v_lead;
  insert into public.lead_notes (workspace_id, lead_id, author_id, content)
  values (v_p.workspace_id, v_lead, null,
          'Promoted to Qualified Leads from Audience Intelligence workspace by ' || private.actor_name() || '.');
  perform private.notify_members(v_p.workspace_id, 'lead', 'New lead added: ' || v_p.full_name,
    'Priority ' || v_prio || ' · Opp ' || v_p.opportunity_score || ' / Prof ' || v_p.professional_score
      || ' / Conf ' || v_p.evidence_confidence || '%',
    '/leads', 'qualified_lead', v_lead, null, v_uid);
  perform private.end_workflow();
  return query select v_lead, true;
end;
$$;

-- Human approval for CRM transfer. Requires a human-verified profile (always) and
-- blocks duplicates: if another lead of this workspace with the same person name
-- and company is already approved/synced, the lead is marked "Duplicate Detected"
-- for a person to resolve (link_lead_to_crm_contact). Nothing is merged.
create or replace function public.approve_lead_for_crm(p_lead uuid)
returns table (crm_sync_status public.crm_sync_status, message text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_l     public.qualified_leads%rowtype;
  v_p     public.person_profiles%rowtype;
  v_dup   public.qualified_leads%rowtype;
  v_block boolean;
begin
  select * into v_l from public.qualified_leads where id = p_lead for update;
  perform private.assert_member(v_l.workspace_id, 'Lead');
  perform private.assert_can(v_l.workspace_id, array['owner', 'admin', 'reviewer']::public.workspace_role[],
                             'approve leads for CRM transfer');
  select * into v_p from public.person_profiles where workspace_id = v_l.workspace_id and id = v_l.person_profile_id;
  if v_p.verification_status <> 'human_verified' then
    raise exception 'Human verification is required before approving a lead for CRM transfer'
      using errcode = 'check_violation';
  end if;
  if v_l.crm_sync_status in ('Approved for CRM', 'Synced') then
    return query select v_l.crm_sync_status, 'Lead is already approved for CRM transfer.'::text;
    return;
  end if;

  perform private.begin_workflow('approve_lead_for_crm');
  select w.block_duplicate_crm_transfer into v_block from public.workspaces w where w.id = v_l.workspace_id;
  if v_block then
    select l2.* into v_dup
    from public.qualified_leads l2
    join public.person_profiles p2 on p2.workspace_id = l2.workspace_id and p2.id = l2.person_profile_id
    where l2.workspace_id = v_l.workspace_id and l2.id <> v_l.id
      and l2.crm_sync_status in ('Approved for CRM', 'Synced')
      and lower(btrim(p2.full_name)) = lower(btrim(v_p.full_name))
      and (p2.company_id is not distinct from v_p.company_id)
      and lower(coalesce(p2.company_name_unlinked, '')) = lower(coalesce(v_p.company_name_unlinked, ''))
    limit 1;
    if v_dup.id is not null then
      update public.qualified_leads
      set crm_sync_status = 'Duplicate Detected', crm_external_id = v_dup.crm_external_id,
          crm_duplicate_reason = 'Matches lead already approved for CRM (' || coalesce(v_dup.crm_external_id, 'pending sync')
                                 || '). Automatic duplicate creation blocked.'
      where id = v_l.id;
      perform private.end_workflow();
      return query select 'Duplicate Detected'::public.crm_sync_status,
        'Existing CRM record detected; duplicate prevented. Link the lead to the existing contact instead.'::text;
      return;
    end if;
  end if;

  update public.qualified_leads
  set crm_sync_status = 'Approved for CRM', crm_approved_by = v_uid, crm_approved_at = now(), crm_duplicate_reason = null
  where id = v_l.id;
  perform private.notify_members(v_l.workspace_id, 'lead', 'Lead approved for CRM: ' || v_p.full_name,
    'Approved by ' || private.actor_name() || '. Queued for CRM sync.', '/leads', 'qualified_lead', v_l.id, null, v_uid);
  perform private.end_workflow();
  return query select 'Approved for CRM'::public.crm_sync_status,
    ('Approved for CRM transfer by ' || private.actor_name() || '.')::text;
end;
$$;

-- Manual duplicate resolution: link the lead to an existing CRM contact.
create or replace function public.link_lead_to_crm_contact(p_lead uuid, p_crm_external_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l public.qualified_leads%rowtype;
begin
  select * into v_l from public.qualified_leads where id = p_lead for update;
  perform private.assert_member(v_l.workspace_id, 'Lead');
  perform private.assert_can(v_l.workspace_id, array['owner', 'admin', 'reviewer']::public.workspace_role[],
                             'link leads to CRM contacts');
  if p_crm_external_id is null or length(btrim(p_crm_external_id)) not between 1 and 200 then
    raise exception 'CRM contact id is required' using errcode = 'invalid_parameter_value';
  end if;
  perform private.begin_workflow('link_lead_to_crm_contact');
  begin
    update public.qualified_leads
    set crm_sync_status = 'Synced', crm_external_id = btrim(p_crm_external_id), crm_duplicate_reason = null,
        crm_approved_by = (select auth.uid()), crm_approved_at = now()
    where id = v_l.id;
  exception when unique_violation then
    raise exception 'That CRM contact is already linked to another lead' using errcode = 'unique_violation';
  end;
  perform private.end_workflow();
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Research
-- -----------------------------------------------------------------------------
create or replace function public.enqueue_profile_research(p_profile uuid, p_trigger_comment uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.person_profiles%rowtype;
  v_job uuid;
begin
  select * into v_p from public.person_profiles where id = p_profile;
  perform private.assert_member(v_p.workspace_id, 'Profile');
  perform private.assert_can(v_p.workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[],
                             'request research');
  perform private.begin_workflow('enqueue_profile_research');
  v_job := private.enqueue_research(v_p.workspace_id, v_p.id, p_trigger_comment,
             'Queued by ' || private.actor_name() || ' for profile research.');
  perform private.end_workflow();
  return v_job;
end;
$$;

create or replace function public.retry_research_job(p_job uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_j public.research_jobs%rowtype;
begin
  select * into v_j from public.research_jobs where id = p_job for update;
  perform private.assert_member(v_j.workspace_id, 'Research job');
  perform private.assert_can(v_j.workspace_id, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[],
                             'retry research');
  if v_j.status not in ('Research failed', 'Manual review required') then
    raise exception 'Only failed jobs or jobs needing manual review can be retried' using errcode = 'object_not_in_prerequisite_state';
  end if;
  perform private.begin_workflow('retry_research_job');
  begin
    update public.research_jobs
    set status = 'Research pending', current_stage = 'Profile research', requested_by = (select auth.uid()),
        started_at = null, finished_at = null
    where id = v_j.id;
  exception when unique_violation then
    raise exception 'Another research job is already active for this profile' using errcode = 'unique_violation';
  end;
  insert into public.research_job_events (workspace_id, research_job_id, stage, status, message, actor_id)
  values (v_j.workspace_id, v_j.id, 'Profile research', 'Research pending',
          'Retry requested by ' || private.actor_name() || '.', (select auth.uid()));
  perform private.end_workflow();
  return v_j.id;
end;
$$;

-- Research note for a profile or a company; for a profile with a URL it also
-- records user-supplied evidence awaiting review (created_by = the author, so the
-- author, if an analyst, can never approve it).
create or replace function public.add_research_note(p_note text, p_profile uuid default null,
  p_company uuid default null, p_url text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_ws   uuid;
  v_note text := btrim(coalesce(p_note, ''));
  v_url  text := nullif(btrim(coalesce(p_url, '')), '');
  v_id   uuid;
begin
  if num_nonnulls(p_profile, p_company) <> 1 then
    raise exception 'Give either a profile or a company' using errcode = 'invalid_parameter_value';
  end if;
  if p_profile is not null then
    select workspace_id into v_ws from public.person_profiles where id = p_profile;
  else
    select workspace_id into v_ws from public.companies where id = p_company;
  end if;
  perform private.assert_member(v_ws, case when p_profile is not null then 'Profile' else 'Company' end);
  perform private.assert_can(v_ws, array['owner', 'admin', 'analyst', 'reviewer']::public.workspace_role[],
                             'add research notes');
  if length(v_note) not between 1 and 5000 then
    raise exception 'Note must be 1–5000 characters' using errcode = 'invalid_parameter_value';
  end if;
  if v_url is not null and (v_url !~* '^https?://' or length(v_url) > 2048) then
    raise exception 'URL must start with http:// or https://' using errcode = 'invalid_parameter_value';
  end if;

  perform private.begin_workflow('add_research_note');
  insert into public.research_notes (workspace_id, person_profile_id, company_id, note, source_url, created_by)
  values (v_ws, p_profile, p_company, v_note, v_url, v_uid)
  returning id into v_id;
  if p_profile is not null and v_url is not null then
    insert into public.profile_evidence (workspace_id, person_profile_id, attribute_name, extracted_value, evidence_url,
      source_type, extracted_description, confidence, verification_status, origin, created_by)
    values (v_ws, p_profile, 'Analyst Research Reference', left(v_note, 72), v_url, 'User-supplied URLs', v_note, 85,
            'awaiting_review', 'user_supplied', v_uid);
  end if;
  perform private.end_workflow();
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Notifications (invoker: RLS limits it to the caller's own rows)
-- -----------------------------------------------------------------------------
create or replace function public.mark_notifications_read(p_workspace uuid, p_ids uuid[] default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.notifications n
  set read_at = now()
  where n.workspace_id = p_workspace and n.recipient_id = (select auth.uid()) and n.read_at is null
    and (p_ids is null or n.id = any (p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Data-principal erasure (DPDP): owner/admin with MFA
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 8. Privileges: clients (authenticated) only; never anon, never PUBLIC.
-- -----------------------------------------------------------------------------
revoke all on function
  public.review_profile(uuid, public.verification_action, text),
  public.verify_evidence(uuid, public.verification_status),
  public.verify_leadership_evidence(uuid, public.verification_status),
  public.link_social_identity(uuid, uuid, public.identity_match_status, text),
  public.unlink_social_identity(uuid, text),
  public.set_comment_relevance(uuid, boolean),
  public.create_or_get_lead(uuid, text),
  public.approve_lead_for_crm(uuid),
  public.link_lead_to_crm_contact(uuid, text),
  public.enqueue_profile_research(uuid, uuid),
  public.retry_research_job(uuid),
  public.add_research_note(text, uuid, uuid, text),
  public.mark_notifications_read(uuid, uuid[]),
  public.erase_person(uuid)
from public, anon;

grant execute on function
  public.review_profile(uuid, public.verification_action, text),
  public.verify_evidence(uuid, public.verification_status),
  public.verify_leadership_evidence(uuid, public.verification_status),
  public.link_social_identity(uuid, uuid, public.identity_match_status, text),
  public.unlink_social_identity(uuid, text),
  public.set_comment_relevance(uuid, boolean),
  public.create_or_get_lead(uuid, text),
  public.approve_lead_for_crm(uuid),
  public.link_lead_to_crm_contact(uuid, text),
  public.enqueue_profile_research(uuid, uuid),
  public.retry_research_job(uuid),
  public.add_research_note(text, uuid, uuid, text),
  public.mark_notifications_read(uuid, uuid[]),
  public.erase_person(uuid)
to authenticated;
