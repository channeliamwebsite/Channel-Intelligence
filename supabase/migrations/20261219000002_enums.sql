-- =============================================================================
-- 0002 · Enumerated types
-- D4: enum labels are identical to the frontend's TypeScript unions, so the
--     generated database types match src/types/* without any mapping.
-- D5: processing_status gains 'Pending Classification' (state before AI runs).
-- D15: retention_category for configurable retention policies.
-- Types are created now so later migrations only add tables.
-- =============================================================================

-- Platforms / taxonomy --------------------------------------------------------
create type public.platform as enum ('YouTube', 'Instagram', 'Facebook', 'Meta Ads');

create type public.industry as enum (
  'Technology', 'Finance', 'Healthcare', 'Education', 'Manufacturing', 'Media',
  'Retail', 'Energy & Logistics', 'Real Estate', 'Other', 'Unknown'
);

create type public.verification_status as enum (
  'human_verified', 'awaiting_review', 'unverified', 'uncertain', 'rejected'
);

-- Access control (D2) ---------------------------------------------------------
create type public.workspace_role as enum ('owner', 'admin', 'analyst', 'reviewer', 'viewer');

-- Content & comments ----------------------------------------------------------
create type public.content_source_type as enum (
  'YouTube Editorial', 'YouTube Interview', 'YouTube Business Story',
  'Instagram Reel', 'Facebook Post', 'Meta Campaign'
);

create type public.collection_status as enum ('Active', 'Paused', 'Disabled', 'Demo Seed');

create type public.interaction_type as enum ('comment', 'reply');

create type public.comment_category as enum (
  'Business Interest', 'Partnership Interest', 'Sponsorship Interest', 'Event Interest',
  'Business Advisory', 'Editorial Interest', 'Professional Networking',
  'Entrepreneurial Interest', 'Product/Service Enquiry', 'General Appreciation',
  'Educational Interest', 'Irrelevant/Spam'
);

create type public.sentiment as enum ('Positive', 'Neutral', 'Critical', 'Inquisitive');

create type public.intent_level as enum ('High', 'Medium', 'Low', 'None');

create type public.processing_status as enum (
  'Pending Classification', 'Classified', 'Queued for Research', 'Reviewed', 'Filtered Out'
);

-- Identities, people, evidence ------------------------------------------------
create type public.identity_match_status as enum ('Confirmed', 'Potential', 'Unmatched', 'Manually linked');

create type public.professional_category as enum (
  'CEO', 'Managing Director', 'Founder', 'Co-founder', 'Entrepreneur', 'Business Owner',
  'Investor', 'Chairman', 'Director', 'CTO', 'CFO', 'COO', 'CXO', 'Vice President',
  'General Manager', 'Senior Executive', 'Consultant', 'Industry Expert', 'Other', 'Unknown'
);

create type public.evidence_source_type as enum (
  'Public social profile information', 'Company websites', 'Company leadership pages',
  'Public professional directories', 'User-supplied URLs'
);

create type public.evidence_origin as enum ('ai_inference', 'human_verified', 'user_supplied');

create type public.relevance_level as enum ('High', 'Medium', 'Low');

-- Leads & CRM -----------------------------------------------------------------
create type public.lead_priority as enum ('A', 'B', 'C', 'D');

create type public.lead_status as enum (
  'New', 'Awaiting Verification', 'Qualified', 'Contacted', 'Interested', 'Converted', 'Rejected'
);

create type public.crm_sync_status as enum (
  'Not Synced', 'Pending Approval', 'Approved for CRM', 'Synced', 'Duplicate Detected', 'Sync Failed'
);

-- Research & verification -----------------------------------------------------
create type public.research_job_status as enum (
  'Research pending', 'Research running', 'Research completed', 'Research failed', 'Manual review required'
);

create type public.pipeline_stage as enum (
  'Comment collection', 'Comment classification', 'Unique identity detection',
  'Business relevance filtering', 'Profile research', 'Evidence extraction', 'Verification queue'
);

create type public.verification_action as enum (
  'Approved', 'Rejected', 'Edited', 'Marked Uncertain', 'Requested Research'
);

-- Notifications, integrations, AI, operations ---------------------------------
create type public.notification_category as enum ('verification', 'lead', 'research', 'identity', 'system');

-- D14: no 'supabase' / 'claude' providers.
create type public.integration_provider as enum ('youtube', 'instagram', 'facebook', 'meta_ads', 'gemini', 'crm');

create type public.integration_status as enum (
  'Not Configured', 'Connected', 'Permission Required', 'App Review Required',
  'Unsupported', 'Token Expired', 'Error'
);

create type public.ai_target_type as enum ('comment', 'person_profile', 'company');

create type public.ai_task as enum ('comment_classification', 'profile_research', 'profile_summary', 'company_research');

create type public.run_status as enum ('queued', 'running', 'succeeded', 'failed');

-- D15: data categories with configurable retention -------------------------------
create type public.retention_category as enum (
  'unqualified_comments',     -- comments never classified as business-relevant
  'unqualified_identities',   -- identities never linked to a profile
  'rejected_profiles',        -- profiles rejected in verification
  'ai_raw_outputs',           -- ai_analyses.output payloads (summaries kept)
  'notifications',
  'ingestion_runs',
  'audit_log'                 -- minimum 24 months (enforced by check constraint)
);
