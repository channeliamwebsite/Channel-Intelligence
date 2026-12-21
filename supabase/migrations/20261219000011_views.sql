-- =============================================================================
-- 0011 · Read views (DATABASE_SCHEMA.md §6)
-- Every view is security_invoker = true, so the caller's RLS applies to every
-- underlying table: a view can never show another workspace's rows.
-- Derived values (counts, platforms, the lead's three scores) are computed here,
-- never stored twice. Lead scores come from the profile (authoritative values).
-- =============================================================================

-- Content sources + comments collected.
create view public.v_content_sources with (security_invoker = true) as
select s.id, s.workspace_id, s.platform, s.source_type, s.title, s.url, s.external_content_id, s.account_name,
       s.collection_status, s.integration_id, s.published_at, s.last_collected_at, s.created_by,
       s.created_at, s.updated_at,
       (select count(*) from public.comments c
        where c.workspace_id = s.workspace_id and c.content_source_id = s.id)::integer as comments_collected
from public.content_sources s;

-- Social identities + interaction statistics.
create view public.v_social_identities with (security_invoker = true) as
select i.id, i.workspace_id, i.platform, i.platform_user_id, i.username, i.display_name, i.public_profile_url,
       i.avatar_url, i.bio_snippet, i.person_profile_id, i.candidate_profile_id, i.match_status, i.match_note,
       i.matched_by, i.matched_at, i.created_at, i.updated_at,
       st.interaction_count, st.first_seen_at, st.last_seen_at
from public.social_identities i
cross join lateral (
  select count(*)::integer as interaction_count, min(c.published_at) as first_seen_at, max(c.published_at) as last_seen_at
  from public.comments c
  where c.workspace_id = i.workspace_id and c.social_identity_id = i.id) st;

-- Comments + platform, source title, commenter (= the identity's linked profile) and related comments.
create view public.v_comments with (security_invoker = true) as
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
         limit 50) as related_comment_ids
from public.comments c
join public.content_sources s on s.workspace_id = c.workspace_id and s.id = c.content_source_id
join public.social_identities i on i.workspace_id = c.workspace_id and i.id = c.social_identity_id;

-- Person profiles + derived fields (company name, platforms, social links, interaction stats).
create view public.v_person_profiles with (security_invoker = true) as
select p.id, p.workspace_id, p.full_name, p.primary_handle, p.avatar_url, p.designation, p.professional_category,
       p.recommended_classification, p.company_id, p.company_name_unlinked,
       coalesce(co.name, p.company_name_unlinked, 'Unknown') as company_name,
       p.industry, p.location, p.website, p.professional_score, p.opportunity_score, p.evidence_confidence,
       p.verification_status, p.verified_by, vu.full_name as verified_by_name, p.verified_at,
       p.is_business_relevant, p.recommended_priority, p.intelligence_summary, p.created_at, p.updated_at,
       ids.platforms, ids.social_links,
       st.total_comments, st.first_interaction, st.latest_interaction
from public.person_profiles p
left join public.companies co on co.workspace_id = p.workspace_id and co.id = p.company_id
left join public.user_profiles vu on vu.id = p.verified_by
cross join lateral (
  select coalesce(array_agg(distinct i.platform), '{}'::public.platform[]) as platforms,
         coalesce(jsonb_agg(jsonb_build_object('platform', i.platform, 'url', i.public_profile_url))
                  filter (where i.public_profile_url is not null), '[]'::jsonb) as social_links
  from public.social_identities i
  where i.workspace_id = p.workspace_id and i.person_profile_id = p.id) ids
cross join lateral (
  select count(c.id)::integer as total_comments, min(c.published_at) as first_interaction,
         max(c.published_at) as latest_interaction
  from public.social_identities i
  join public.comments c on c.workspace_id = i.workspace_id and c.social_identity_id = i.id
  where i.workspace_id = p.workspace_id and i.person_profile_id = p.id) st;

-- Leads + the profile's AUTHORITATIVE scores (never copied onto the lead) and display fields.
create view public.v_qualified_leads with (security_invoker = true) as
select l.id, l.workspace_id, l.person_profile_id, l.priority, l.status, l.crm_sync_status, l.crm_external_id,
       l.crm_approved_by, au.full_name as crm_approved_by_name, l.crm_approved_at, l.crm_duplicate_reason,
       l.assigned_to, asg.full_name as assigned_to_name, l.suggested_track, l.created_by, l.created_at, l.updated_at,
       p.professional_score, p.opportunity_score, p.evidence_confidence, p.verification_status,
       p.full_name, p.designation, p.avatar_url, p.company_id,
       coalesce(co.name, p.company_name_unlinked, 'Unknown') as company_name, p.industry
from public.qualified_leads l
join public.person_profiles p on p.workspace_id = l.workspace_id and p.id = l.person_profile_id
left join public.companies co on co.workspace_id = p.workspace_id and co.id = p.company_id
left join public.user_profiles asg on asg.id = l.assigned_to
left join public.user_profiles au on au.id = l.crm_approved_by;

-- Companies + counts (CompanyWithStats list fields).
create view public.v_companies with (security_invoker = true) as
select co.id, co.workspace_id, co.name, co.website, co.industry, co.location, co.description, co.employee_range,
       co.business_relevance, co.created_by, co.created_at, co.updated_at,
       (select count(*) from public.person_profiles p
        where p.workspace_id = co.workspace_id and p.company_id = co.id)::integer as profile_count,
       (select count(*) from public.person_profiles p
        join public.social_identities i on i.workspace_id = p.workspace_id and i.person_profile_id = p.id
        where p.workspace_id = co.workspace_id and p.company_id = co.id)::integer as identity_count,
       (select count(*) from public.person_profiles p
        join public.social_identities i on i.workspace_id = p.workspace_id and i.person_profile_id = p.id
        join public.comments c on c.workspace_id = i.workspace_id and c.social_identity_id = i.id
        where p.workspace_id = co.workspace_id and p.company_id = co.id)::integer as total_interactions,
       (select count(*) from public.qualified_leads l
        join public.person_profiles p on p.workspace_id = l.workspace_id and p.id = l.person_profile_id
        where p.workspace_id = co.workspace_id and p.company_id = co.id)::integer as lead_count
from public.companies co;

-- Research jobs + evidence count and display fields.
create view public.v_research_jobs with (security_invoker = true) as
select j.id, j.workspace_id, j.person_profile_id, j.social_identity_id, j.trigger_comment_id, j.status,
       j.current_stage, j.business_relevance_passed, j.attempts, j.last_error, j.sources_checked, j.requested_by,
       j.started_at, j.finished_at, j.created_at, j.updated_at,
       (select count(*) from public.profile_evidence e
        where e.workspace_id = j.workspace_id and e.research_job_id = j.id)::integer as evidence_extracted_count,
       p.full_name as profile_name, p.designation as profile_designation,
       i.platform as identity_platform, i.username as identity_username,
       left(c.comment_text, 280) as trigger_comment_excerpt
from public.research_jobs j
join public.person_profiles p on p.workspace_id = j.workspace_id and p.id = j.person_profile_id
left join public.social_identities i on i.workspace_id = j.workspace_id and i.id = j.social_identity_id
left join public.comments c on c.workspace_id = j.workspace_id and c.id = j.trigger_comment_id;

-- Verification queue: awaiting review first, then uncertain; highest opportunity first (getQueue()).
create view public.v_verification_queue with (security_invoker = true) as
select v.*, case v.verification_status when 'awaiting_review' then 0 else 1 end as queue_rank
from public.v_person_profiles v
where v.verification_status in ('awaiting_review', 'uncertain')
order by queue_rank, v.opportunity_score desc;

grant select on public.v_content_sources, public.v_social_identities, public.v_comments, public.v_person_profiles,
  public.v_qualified_leads, public.v_companies, public.v_research_jobs, public.v_verification_queue
  to authenticated;
