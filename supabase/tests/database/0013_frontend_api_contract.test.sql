-- Frontend <-> database contract tests (src/backend/api.ts).
-- Replays, as PostgREST does (role authenticated + JWT claims), every read the live
-- data layer issues and every write the actions make, for all five roles, plus
-- workspace isolation and an EMPTY workspace. Test data only; rolled back.


-- ============================================================ fixtures (as postgres)
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'owner.a@example.com',    now()),  -- A owner    ws1
  ('00000000-0000-0000-0000-00000000000d', 'admin.d@example.com',    now()),  -- D admin    ws1
  ('00000000-0000-0000-0000-00000000000e', 'analyst.n@example.com',  now()),  -- N analyst  ws1
  ('00000000-0000-0000-0000-000000000003', 'analyst.m@example.com',  now()),  -- M analyst  ws1
  ('00000000-0000-0000-0000-00000000000c', 'reviewer.r@example.com', now()),  -- R reviewer ws1
  ('00000000-0000-0000-0000-00000000000f', 'viewer.v@example.com',   now()),  -- V viewer   ws1
  ('00000000-0000-0000-0000-00000000000b', 'owner.b@example.com',    now());  -- B owner    ws2
reset role;

insert into public.workspaces (id, name, slug) values
  ('10000000-0000-0000-0000-000000000001', 'Channeliam', 'channeliam'),
  ('10000000-0000-0000-0000-000000000002', 'Other Tenant', 'other-tenant');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'admin'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'analyst'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'analyst'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'reviewer'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000f', 'viewer'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'owner');

insert into public.content_sources (id, workspace_id, platform, source_type, title, url, external_content_id, account_name) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview',
   'Founder interview', 'https://youtube.com/watch?v=a1', 'yt-a1', 'Channeliam'),
  ('20000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000002', 'Instagram', 'Instagram Reel',
   'Other reel', 'https://instagram.com/p/x9', 'ig-x9', 'Other');

insert into public.social_identities (id, workspace_id, platform, platform_user_id, username, display_name, public_profile_url) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'YouTube', 'yt-u1', '@asha', 'Asha Rao', 'https://youtube.com/@asha'),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'YouTube', 'yt-u2', '@asha.r', 'Asha Rao', null),
  ('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'YouTube', 'yt-u3', '@erase.me', 'Erase Me', null),
  ('30000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000002', 'Instagram', 'ig-u9', 'other', 'Other Person', null);

insert into public.companies (id, workspace_id, name, website) values
  ('70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Acme', 'https://acme.example'),
  ('70000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000002', 'Other Co', 'https://other.example');

-- Two different people who share a name (must never be merged automatically).
insert into public.person_profiles (id, workspace_id, full_name, company_name_unlinked, professional_score, opportunity_score,
                                    evidence_confidence, verification_status, is_business_relevant) values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Asha Rao', 'Acme Labs', 90, 90, 80, 'awaiting_review', true),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Asha Rao', 'Acme Labs', 60, 60, 55, 'unverified', true),
  ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'Erase Me', null, 10, 10, 10, 'unverified', false),
  ('40000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000002', 'Other Person', null, 70, 70, 70, 'awaiting_review', true);

insert into public.comments (id, workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id,
                             comment_text, published_at, processing_status, category, sentiment, business_intent, relevance_score,
                             is_business_relevant) values
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001', 'comment', 'c-1', 'We would love to partner with you', now() - interval '2 days',
   'Classified', 'Partnership Interest', 'Positive', 'High', 88, true),
  ('50000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000003', 'comment', 'c-3', 'Personal data to erase', now() - interval '1 day',
   'Classified', 'General Appreciation', 'Neutral', 'None', 5, false),
  ('50000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000009',
   '30000000-0000-0000-0000-000000000009', 'comment', 'c-9', 'Other tenant comment', now(),
   'Classified', 'Business Interest', 'Positive', 'Medium', 70, true);
insert into public.comments (id, workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id,
                             comment_text, published_at) values
  ('50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000002', 'comment', 'c-2', 'Not classified yet', now());

-- E1: AI evidence for P1. E2: evidence analyst N supplied for P2.
insert into public.profile_evidence (id, workspace_id, person_profile_id, attribute_name, extracted_value, evidence_url,
                                     source_type, confidence, origin, created_by) values
  ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001',
   'Designation', 'Founder', 'https://acme.example/team', 'Company leadership pages', 80, 'ai_inference', null),
  ('60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002',
   'Analyst Research Reference', 'Profile link', 'https://example.com/asha', 'User-supplied URLs', 85, 'user_supplied',
   '00000000-0000-0000-0000-00000000000e');

insert into public.company_leadership_evidence (id, workspace_id, company_id, executive_name, claimed_role, source_type, source_url, confidence) values
  ('61000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001',
   'Asha Rao', 'Founder', 'Company leadership pages', 'https://acme.example/team', 75);


-- Empty workspace (ws3) with its own owner: what a brand-new production workspace looks like.
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000033', 'owner.e@example.com', now());
reset role;
insert into public.workspaces (id, name, slug) values ('10000000-0000-0000-0000-000000000003', 'Empty', 'empty');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000033', 'owner');

-- ============================================================ 1. read contract (exact api.ts selects)
select tests.as_user('00000000-0000-0000-0000-00000000000f');   -- viewer, ws1
select tests.lives($$select id,name,region_focus,min_business_relevance_for_research,high_priority_opportunity_threshold,block_auto_merge_by_name,block_duplicate_crm_transfer,require_human_verification_before_crm,email_digest_enabled,verification_alerts_enabled,is_demo from public.workspaces where id = '10000000-0000-0000-0000-000000000001'$$, 'read: settings columns');
select tests.lives($$select * from public.list_workspace_members('10000000-0000-0000-0000-000000000001')$$, 'read: list_workspace_members');
select tests.lives($$select * from public.v_content_sources where workspace_id = '10000000-0000-0000-0000-000000000001' order by id limit 1000$$, 'read: v_content_sources');
select tests.lives($$select * from public.v_social_identities where workspace_id = '10000000-0000-0000-0000-000000000001' order by id$$, 'read: v_social_identities');
select tests.lives($$select id,content_source_id,social_identity_id,parent_comment_id,interaction_type,comment_text,like_count,published_at,processing_status,category,sentiment,business_intent,editorial_relevance,partnership_interest,sponsorship_interest,event_interest,advisory_interest,industry,relevance_score,industry_keywords,suggested_opportunity,is_business_relevant,platform,commenter_id,related_comment_ids from public.v_comments where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: v_comments columns');
select tests.lives($$select id,full_name,primary_handle,avatar_url,designation,professional_category,recommended_classification,company_id,company_name,industry,location,website,professional_score,opportunity_score,evidence_confidence,verification_status,verified_by_name,verified_at,is_business_relevant,recommended_priority,intelligence_summary,created_at,platforms,social_links,total_comments,first_interaction,latest_interaction from public.v_person_profiles where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: v_person_profiles columns used by mapper');
select tests.lives($$select id,person_profile_id,attribute_name,extracted_value,evidence_url,source_type,extracted_description,confidence,verification_status,origin,researched_at from public.profile_evidence where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: profile_evidence columns');
select tests.lives($$select id,person_profile_id,company_id,note,source_url,created_by,created_at from public.research_notes where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: research_notes');
select tests.lives($$select id,name,website,industry,location,description,employee_range,business_relevance from public.v_companies where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: v_companies columns');
select tests.lives($$select id,company_id,person_profile_id,executive_name,claimed_role,source_type,source_url,confidence,verification_status,observed_at from public.company_leadership_evidence where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: leadership evidence');
select tests.lives($$select id,person_profile_id,priority,status,crm_sync_status,crm_external_id,crm_approved_by_name,crm_approved_at,crm_duplicate_reason,assigned_to,assigned_to_name,suggested_track,created_at,updated_at,professional_score,opportunity_score,evidence_confidence from public.v_qualified_leads where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: v_qualified_leads columns');
select tests.lives($$select id,lead_id,author_id,content,created_at from public.lead_notes where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: lead_notes');
select tests.lives($$select id,person_profile_id,social_identity_id,trigger_comment_id,status,current_stage,business_relevance_passed,attempts,last_error,sources_checked,created_at,updated_at,evidence_extracted_count from public.v_research_jobs where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: v_research_jobs columns');
select tests.lives($$select id,research_job_id,stage,status,message,evidence_added,created_at from public.research_job_events where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: research_job_events');
select tests.lives($$select id,person_profile_id,action,previous_status,new_status,reviewer_id,note,created_at from public.verification_events where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: verification_events');
select tests.lives($$select id,target_type,comment_id,person_profile_id,provider,model,summary,confidence,extracted_signals,created_at from public.ai_analyses where workspace_id = '10000000-0000-0000-0000-000000000001' and status = 'succeeded'$$, 'read: ai_analyses');
select tests.lives($$select id,category,title,description,link_path,read_at,created_at from public.notifications where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: notifications');
select tests.lives($$select id,provider,status,status_detail,last_synced_at from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 'read: integrations');
-- Isolation: the same reads filtered to another workspace return nothing.
select tests.rows($$select count(*) from public.v_content_sources where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'isolation: ws2 sources invisible');
select tests.rows($$select count(*) from public.v_comments where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'isolation: ws2 comments invisible');
select tests.rows($$select count(*) from public.v_person_profiles where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'isolation: ws2 profiles invisible');
select tests.rows($$select count(*) from public.v_companies where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'isolation: ws2 companies invisible');
select tests.rows($$select count(*) from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'isolation: ws2 integrations invisible');
select tests.rows($$select count(*) from public.workspaces where id = '10000000-0000-0000-0000-000000000002'$$, 0, 'isolation: ws2 settings invisible');
select tests.throws($$select * from public.list_workspace_members('10000000-0000-0000-0000-000000000002')$$, null, 'isolation: cannot list ws2 members');
select tests.as_postgres();

-- ============================================================ 2. empty workspace
select tests.as_user('00000000-0000-0000-0000-000000000033', 'aal2');
select tests.rows($$select count(*) from public.workspaces where id = '10000000-0000-0000-0000-000000000003'$$, 1, 'empty ws: settings row loads');
select tests.rows($$select count(*) from public.list_workspace_members('10000000-0000-0000-0000-000000000003')$$, 1, 'empty ws: one member (the owner)');
select tests.rows($$select count(*) from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000003'$$, 6, 'empty ws: default integration rows exist');
select tests.rows($$select (select count(*) from public.v_content_sources) + (select count(*) from public.v_social_identities) + (select count(*) from public.v_comments) + (select count(*) from public.v_person_profiles) + (select count(*) from public.v_companies) + (select count(*) from public.v_qualified_leads) + (select count(*) from public.v_research_jobs) + (select count(*) from public.profile_evidence) + (select count(*) from public.research_notes) + (select count(*) from public.lead_notes) + (select count(*) from public.verification_events) + (select count(*) from public.ai_analyses) + (select count(*) from public.notifications)$$, 0, 'empty ws: every data relation returns zero rows');
select tests.as_postgres();

-- ============================================================ 3. content sources (add / update / toggle)
select tests.as_user('00000000-0000-0000-0000-00000000000e');   -- analyst
select tests.lives($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name) values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 'New', 'https://youtube.com/watch?v=n1', 'yt-n1', 'Channeliam')$$, 'analyst: addContentSource');
select tests.rows($$with u as (update public.content_sources set collection_status = 'Disabled' where workspace_id = '10000000-0000-0000-0000-000000000001' and id = '20000000-0000-0000-0000-000000000001' returning id) select count(*) from u$$, 1, 'analyst: toggleSourceStatus updates 1 row');
select tests.rows($$with u as (update public.content_sources set title = 'Edited' where workspace_id = '10000000-0000-0000-0000-000000000001' and id = '20000000-0000-0000-0000-000000000001' returning id) select count(*) from u$$, 1, 'analyst: updateContentSource');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name) values ('10000000-0000-0000-0000-000000000002', 'YouTube', 'YouTube Interview', 'X', 'https://youtube.com/watch?v=x', 'yt-x', 'X')$$, '42501', 'analyst: cannot add a source to another workspace');
select tests.rows($$with u as (update public.content_sources set title = 'Hijack' where id = '20000000-0000-0000-0000-000000000009' returning id) select count(*) from u$$, 0, 'analyst: cannot update another workspace''s source');
select tests.as_user('00000000-0000-0000-0000-00000000000c');   -- reviewer
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name) values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 'R', 'https://youtube.com/watch?v=r', 'yt-r', 'R')$$, '42501', 'reviewer: cannot add sources');
select tests.rows($$with u as (update public.content_sources set title = 'R' where id = '20000000-0000-0000-0000-000000000001' returning id) select count(*) from u$$, 0, 'reviewer: source update affects 0 rows (app reports permission error)');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');   -- owner without MFA
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name) values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 'O', 'https://youtube.com/watch?v=o', 'yt-o', 'O')$$, '42501', 'owner without MFA: cannot add sources');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.lives($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name) values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 'O2', 'https://youtube.com/watch?v=o2', 'yt-o2', 'O')$$, 'owner with MFA: addContentSource');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name, collection_status) values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 'D', 'https://youtube.com/watch?v=d', 'yt-d', 'O', 'Demo Seed')$$, '42501', 'no client can create Demo Seed sources');
select tests.as_postgres();

-- ============================================================ 4. comments, research notes
select tests.as_user('00000000-0000-0000-0000-00000000000c');   -- reviewer
select tests.lives($$select public.set_comment_relevance('50000000-0000-0000-0000-000000000001', false)$$, 'reviewer: setCommentRelevance');
select tests.throws($$select public.set_comment_relevance('50000000-0000-0000-0000-000000000002', true)$$, '55000', 'setCommentRelevance refused while pending classification');
select tests.throws($$select public.set_comment_relevance('50000000-0000-0000-0000-000000000009', true)$$, 'P0002', 'setCommentRelevance on another workspace''s comment: not found');
select tests.lives($$select public.add_research_note('Company note', null, '70000000-0000-0000-0000-000000000001', 'https://acme.example/news')$$, 'reviewer: addCompanyResearch');
select tests.lives($$select public.add_research_note('Profile note', '40000000-0000-0000-0000-000000000002', null, null)$$, 'reviewer: addProfileResearchNote');
select tests.throws($$select public.add_research_note('X', null, '70000000-0000-0000-0000-000000000009', null)$$, 'P0002', 'addCompanyResearch on another workspace''s company: not found');
select tests.as_user('00000000-0000-0000-0000-00000000000f');   -- viewer
select tests.throws($$select public.set_comment_relevance('50000000-0000-0000-0000-000000000001', true)$$, '42501', 'viewer: cannot setCommentRelevance');
select tests.throws($$select public.add_research_note('V', '40000000-0000-0000-0000-000000000002', null, null)$$, '42501', 'viewer: cannot add research notes');
select tests.as_postgres();

-- ============================================================ 5. profiles (edit / review), evidence, identities
select tests.as_user('00000000-0000-0000-0000-00000000000e');   -- analyst
select tests.rows($$with u as (update public.person_profiles set designation = 'CEO', location = 'Kochi', company_id = '70000000-0000-0000-0000-000000000001', company_name_unlinked = null where workspace_id = '10000000-0000-0000-0000-000000000001' and id = '40000000-0000-0000-0000-000000000002' returning id) select count(*) from u$$, 1, 'analyst: updateProfile');
select tests.throws($$update public.person_profiles set verification_status = 'human_verified' where id = '40000000-0000-0000-0000-000000000002'$$, '42501', 'updateProfile cannot touch verification_status (protected field)');
select tests.throws($$update public.person_profiles set company_id = '70000000-0000-0000-0000-000000000009' where id = '40000000-0000-0000-0000-000000000002'$$, null, 'updateProfile cannot reference another workspace''s company');
select tests.lives($$select public.link_social_identity('30000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'Manually linked', null)$$, 'analyst: linkIdentity');
select tests.lives($$select public.unlink_social_identity('30000000-0000-0000-0000-000000000002', null)$$, 'analyst: unlinkIdentity');
select tests.throws($$select public.link_social_identity('30000000-0000-0000-0000-000000000009', '40000000-0000-0000-0000-000000000001', 'Manually linked', null)$$, 'P0002', 'linkIdentity across workspaces: not found');
select tests.throws($$select public.verify_evidence('60000000-0000-0000-0000-000000000002', 'human_verified')$$, '42501', 'analyst cannot verify evidence they supplied');
select tests.as_user('00000000-0000-0000-0000-00000000000c');   -- reviewer
select tests.throws($$select public.link_social_identity('30000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'Manually linked', null)$$, '42501', 'reviewer: cannot link identities');
select tests.lives($$select public.verify_evidence('60000000-0000-0000-0000-000000000001', 'human_verified')$$, 'reviewer: verifyEvidence');
select tests.ok((select public.review_profile('40000000-0000-0000-0000-000000000001', 'Approved', 'ok')) = 'human_verified', 'reviewer: reviewProfile Approved');
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000009', 'Approved', null)$$, 'P0002', 'reviewProfile on another workspace''s profile: not found');
select tests.as_user('00000000-0000-0000-0000-00000000000f');   -- viewer
select tests.rows($$with u as (update public.person_profiles set designation = 'X' where id = '40000000-0000-0000-0000-000000000002' returning id) select count(*) from u$$, 0, 'viewer: profile edit affects 0 rows');
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000002', 'Rejected', null)$$, '42501', 'viewer: cannot reviewProfile');
select tests.throws($$select public.verify_evidence('60000000-0000-0000-0000-000000000002', 'human_verified')$$, '42501', 'viewer: cannot verifyEvidence');
select tests.as_postgres();

-- ============================================================ 6. leads, notes, CRM
select tests.as_user('00000000-0000-0000-0000-00000000000e');   -- analyst
select tests.ok((select created from public.create_or_get_lead('40000000-0000-0000-0000-000000000001', 'Founder Spotlight')), 'analyst: createOrGetLead creates');
select tests.ok(not (select created from public.create_or_get_lead('40000000-0000-0000-0000-000000000001', null)), 'createOrGetLead second call returns existing lead');
select tests.rows($$with u as (update public.qualified_leads set status = 'Contacted', priority = 'A' where workspace_id = '10000000-0000-0000-0000-000000000001' and person_profile_id = '40000000-0000-0000-0000-000000000001' returning id) select count(*) from u$$, 1, 'analyst: updateLeadStatus / priority');
select tests.rows($$with u as (update public.qualified_leads set assigned_to = '00000000-0000-0000-0000-00000000000c' where person_profile_id = '40000000-0000-0000-0000-000000000001' returning id) select count(*) from u$$, 1, 'analyst: assignLead to a member');
select tests.throws($$update public.qualified_leads set assigned_to = '00000000-0000-0000-0000-00000000000b' where person_profile_id = '40000000-0000-0000-0000-000000000001'$$, '23514', 'assignLead to a non-member is refused');
select tests.throws($$update public.qualified_leads set crm_sync_status = 'Synced' where person_profile_id = '40000000-0000-0000-0000-000000000001'$$, '42501', 'crm_sync_status cannot be written directly');
select tests.lives($$insert into public.lead_notes (workspace_id, lead_id, content) select workspace_id, id, 'Called today' from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'$$, 'analyst: addLeadNote (author defaults to caller)');
select tests.rows($$select count(*) from public.lead_notes where author_id = '00000000-0000-0000-0000-00000000000e'$$, 1, 'lead note author is the caller');
select tests.throws($$select * from public.approve_lead_for_crm((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'))$$, '42501', 'analyst: cannot approve for CRM');
select tests.ok((select created from public.create_or_get_lead('40000000-0000-0000-0000-000000000002', null)), 'lead for unverified profile');
select tests.throws($$update public.qualified_leads set status = 'Qualified' where person_profile_id = '40000000-0000-0000-0000-000000000002'$$, '23514', 'status Qualified requires a verified profile');
select tests.as_user('00000000-0000-0000-0000-00000000000c');   -- reviewer
select tests.ok((select crm_sync_status from public.approve_lead_for_crm((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'))) = 'Approved for CRM', 'reviewer: approveLeadForCrm');
select tests.lives($$select public.link_lead_to_crm_contact((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'), 'CRM-001')$$, 'reviewer: linkLeadToCrmContact');
select tests.as_user('00000000-0000-0000-0000-00000000000f');   -- viewer
select tests.throws($$select * from public.create_or_get_lead('40000000-0000-0000-0000-000000000002', null)$$, '42501', 'viewer: cannot create leads');
select tests.rows($$with u as (update public.qualified_leads set status = 'Contacted' returning id) select count(*) from u$$, 0, 'viewer: lead update affects 0 rows');
select tests.throws($$insert into public.lead_notes (workspace_id, lead_id, content) select workspace_id, id, 'x' from public.qualified_leads limit 1$$, '42501', 'viewer: cannot add lead notes');
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');   -- ws2 owner
select tests.rows($$with u as (update public.qualified_leads set status = 'Contacted' returning id) select count(*) from u$$, 0, 'ws2 owner cannot update ws1 leads');
select tests.as_postgres();

-- ============================================================ 7. research queue
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.ok((select public.enqueue_profile_research('40000000-0000-0000-0000-000000000002', null)) = (select public.enqueue_profile_research('40000000-0000-0000-0000-000000000002', null)), 'requestProfileResearch is idempotent while a job is active');
select tests.throws($$select public.retry_research_job((select id from public.research_jobs where person_profile_id = '40000000-0000-0000-0000-000000000002' limit 1))$$, '55000', 'retryResearchJob refused for a pending job');
select tests.throws($$select public.enqueue_profile_research('40000000-0000-0000-0000-000000000009', null)$$, 'P0002', 'requestProfileResearch across workspaces: not found');
select tests.as_user('00000000-0000-0000-0000-00000000000f');
select tests.throws($$select public.enqueue_profile_research('40000000-0000-0000-0000-000000000002', null)$$, '42501', 'viewer: cannot queue research');
select tests.as_postgres();

-- ============================================================ 8. notifications
select tests.as_user('00000000-0000-0000-0000-00000000000c');
select tests.lives($$select public.mark_notifications_read('10000000-0000-0000-0000-000000000001', null)$$, 'markAllNotificationsRead');
select tests.rows($$select count(*) from public.notifications where read_at is null$$, 0, 'all own notifications read');
select tests.ok((select public.mark_notifications_read('10000000-0000-0000-0000-000000000002', null)) = 0, 'markNotificationsRead on another workspace changes nothing');
select tests.as_postgres();

-- ============================================================ 9. workspace settings
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');   -- admin
select tests.rows($$with u as (update public.workspaces set region_focus = 'India & GCC', email_digest_enabled = false where id = '10000000-0000-0000-0000-000000000001' returning id) select count(*) from u$$, 1, 'admin: updateSettings');
select tests.throws($$update public.workspaces set require_human_verification_before_crm = false where id = '10000000-0000-0000-0000-000000000001'$$, '42501', 'admin cannot change safety rules (owner only)');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');   -- owner
select tests.throws($$update public.workspaces set require_human_verification_before_crm = false where id = '10000000-0000-0000-0000-000000000001'$$, '23514', 'safety rule cannot be switched off, even by the owner');
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal1');
select tests.rows($$with u as (update public.workspaces set region_focus = 'X' where id = '10000000-0000-0000-0000-000000000001' returning id) select count(*) from u$$, 0, 'admin without MFA: settings update affects 0 rows');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.rows($$with u as (update public.workspaces set region_focus = 'X' where id = '10000000-0000-0000-0000-000000000001' returning id) select count(*) from u$$, 0, 'analyst: settings update affects 0 rows');
select tests.as_postgres();

-- ============================================================ 10. team management
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');   -- admin
select tests.lives($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'reviewer')$$, 'admin: setMemberRole');
select tests.throws($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'owner')$$, '42501', 'admin cannot promote to owner');
select tests.lives($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000001', 'new.person@example.com', 'analyst')$$, 'admin: createInvitation');
select tests.rows($$with u as (update public.workspace_invitations set revoked_at = now() where workspace_id = '10000000-0000-0000-0000-000000000001' and email = 'new.person@example.com' returning id) select count(*) from u$$, 1, 'admin: revokeInvitation');
select tests.lives($$select public.remove_member('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003')$$, 'admin: removeMember');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000002', 'x@example.com', 'viewer')$$, '42501', 'admin cannot invite into another workspace');
select tests.as_user('00000000-0000-0000-0000-00000000000e');   -- analyst
select tests.throws($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000f', 'admin')$$, '42501', 'analyst: cannot change roles');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000001', 'y@example.com', 'viewer')$$, '42501', 'analyst: cannot invite');
select tests.rows($$select count(*) from public.workspace_invitations$$, 0, 'analyst: cannot see invitations');
select tests.as_postgres();

-- ============================================================ 11. anon
select tests.as_anon();
select tests.throws($$select * from public.v_content_sources$$, '42501', 'anon: no live data (sources)');
select tests.throws($$select * from public.integrations$$, '42501', 'anon: no live data (integrations)');
select tests.throws($$select public.mark_notifications_read('10000000-0000-0000-0000-000000000001', null)$$, '42501', 'anon: cannot call mark_notifications_read');
select tests.as_postgres();

select * from tests.finish();
