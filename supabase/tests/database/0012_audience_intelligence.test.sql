-- Security and business-rule tests for migrations 0005–0012 (Audience Intelligence).
-- Covers: RLS isolation, cross-workspace rejection, role permissions (incl. MFA),
-- constraints, duplicate prevention, research-job concurrency, verification
-- workflows (AI cannot verify, analysts never approve their own evidence), lead
-- qualification, append-only history, audit, erasure and function permissions.
-- Client calls run as `authenticated`/`anon` with JWT claims, exactly as PostgREST.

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

-- ============================================================ 1. anon gets nothing
select tests.as_anon();
select tests.throws($$select * from public.comments$$,            '42501', 'anon: cannot read comments');
select tests.throws($$select * from public.person_profiles$$,     '42501', 'anon: cannot read person profiles');
select tests.throws($$select * from public.qualified_leads$$,     '42501', 'anon: cannot read leads');
select tests.throws($$select * from public.v_person_profiles$$,   '42501', 'anon: cannot read views');
select tests.throws($$select * from public.notifications$$,       '42501', 'anon: cannot read notifications');
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000001', 'Approved')$$, '42501', 'anon: cannot call review_profile');
select tests.throws($$select * from public.create_or_get_lead('40000000-0000-0000-0000-000000000001')$$, '42501', 'anon: cannot call create_or_get_lead');
select tests.as_postgres();

-- ============================================================ 2. workspace isolation / cross-workspace rejection
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.rows($$select count(*) from public.content_sources$$, 1, 'A sees only ws1 content sources');
select tests.rows($$select count(*) from public.comments$$, 3, 'A sees only ws1 comments');
select tests.rows($$select count(*) from public.person_profiles where id = '40000000-0000-0000-0000-000000000009'$$, 0, 'A cannot see a ws2 profile by id');
select tests.rows($$select count(*) from public.v_comments where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'views do not leak ws2 comments (security_invoker)');
select tests.rows($$select count(*) from public.v_person_profiles where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'views do not leak ws2 profiles');
select tests.rows($$select count(*) from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'A cannot see ws2 integrations');
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000009', 'Approved')$$, 'P0002', 'A cannot review a ws2 profile (generic not found)');
select tests.throws($$select public.link_social_identity('30000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000009')$$, 'P0002', 'A cannot link a ws1 identity to a ws2 profile');
select tests.throws($$select public.set_comment_relevance('50000000-0000-0000-0000-000000000009', false)$$, 'P0002', 'A cannot change a ws2 comment');
select tests.throws($$select public.enqueue_profile_research('40000000-0000-0000-0000-000000000009')$$, 'P0002', 'A cannot queue research for a ws2 profile');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
                      values ('10000000-0000-0000-0000-000000000002', 'YouTube', 'YouTube Interview', 't', 'https://y.example', 'x', 'a')$$,
                    '42501', 'A cannot create a content source in ws2');
select tests.rows($$with u as (update public.person_profiles set designation = 'hijacked' where id = '40000000-0000-0000-0000-000000000009' returning 1) select count(*) from u$$,
                  0, 'A cannot edit a ws2 profile');
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.throws($$select public.link_social_identity('30000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000009')$$, 'P0002', 'B cannot link a ws1 identity into ws2');
select tests.rows($$select count(*) from public.profile_evidence$$, 0, 'B sees no ws1 evidence');
select tests.as_postgres();
-- Composite foreign keys stop rows from pointing across workspaces, even for privileged writers.
select tests.throws($$insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, comment_text, published_at)
                      values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000009', '30000000-0000-0000-0000-000000000001', 'comment', 'x', 'x', now())$$,
                    '23503', 'a ws1 comment cannot reference a ws2 content source');
select tests.throws($$update public.person_profiles set company_id = '70000000-0000-0000-0000-000000000009', company_name_unlinked = null
                      where id = '40000000-0000-0000-0000-000000000001'$$, '23503', 'a ws1 profile cannot belong to a ws2 company');
select tests.throws($$insert into public.research_jobs (workspace_id, person_profile_id, business_relevance_passed)
                      values ('10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000009', true)$$,
                    '23503', 'a ws1 research job cannot target a ws2 profile');

-- ============================================================ 3. role permissions (incl. MFA for owner/admin)
select tests.as_user('00000000-0000-0000-0000-00000000000f');   -- viewer
select tests.rows($$select count(*) from public.person_profiles$$, 3, 'viewer can read ws1 profiles');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
                      values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 't', 'https://y.example', 'v1', 'a')$$,
                    '42501', 'viewer cannot add content sources');
select tests.rows($$with u as (update public.person_profiles set designation = 'x' returning 1) select count(*) from u$$, 0, 'viewer cannot edit profiles');
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000001', 'Approved')$$, '42501', 'viewer cannot verify profiles');
select tests.throws($$select * from public.create_or_get_lead('40000000-0000-0000-0000-000000000001')$$, '42501', 'viewer cannot create leads');
select tests.throws($$select public.enqueue_profile_research('40000000-0000-0000-0000-000000000001')$$, '42501', 'viewer cannot queue research');
select tests.throws($$insert into public.lead_notes (workspace_id, lead_id, content) values ('10000000-0000-0000-0000-000000000001', gen_random_uuid(), 'x')$$,
                    null, 'viewer cannot add lead notes');

select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');   -- owner without MFA
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000001', 'Approved')$$, '42501', 'owner without MFA cannot verify (D21)');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
                      values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 't', 'https://y.example', 'o1', 'a')$$,
                    '42501', 'owner without MFA cannot add content sources');
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal1');   -- admin without MFA
select tests.throws($$select public.approve_lead_for_crm(gen_random_uuid())$$, 'P0002', 'unknown lead ids give a generic not-found');
select tests.rows($$with d as (delete from public.companies where id = '70000000-0000-0000-0000-000000000001' returning 1) select count(*) from d$$,
                  0, 'admin without MFA cannot delete companies');

select tests.as_user('00000000-0000-0000-0000-00000000000e');   -- analyst
select tests.lives($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
                     values ('10000000-0000-0000-0000-000000000001', 'Facebook', 'Facebook Post', 'Post', 'https://fb.example/p1', 'fb-1', 'Channeliam')$$,
                   'analyst can add a content source');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name, collection_status)
                      values ('10000000-0000-0000-0000-000000000001', 'Facebook', 'Facebook Post', 'Post', 'https://fb.example/p2', 'fb-2', 'C', 'Demo Seed')$$,
                    '42501', 'clients cannot create demo-seed sources');
select tests.rows($$with d as (delete from public.companies where id = '70000000-0000-0000-0000-000000000001' returning 1) select count(*) from d$$,
                  0, 'analyst cannot delete companies');
select tests.throws($$update public.person_profiles set verification_status = 'human_verified' where id = '40000000-0000-0000-0000-000000000001'$$,
                    '42501', 'clients cannot set verification status directly');
select tests.throws($$update public.person_profiles set opportunity_score = 99 where id = '40000000-0000-0000-0000-000000000001'$$,
                    '42501', 'clients cannot change scores directly');
select tests.throws($$insert into public.profile_evidence (workspace_id, person_profile_id, attribute_name, extracted_value, evidence_url, source_type, confidence, origin, created_by)
                      values ('10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'a', 'b', 'https://x.example', 'User-supplied URLs', 50, 'user_supplied', '00000000-0000-0000-0000-00000000000e')$$,
                    '42501', 'clients cannot write evidence directly');
select tests.throws($$insert into public.research_jobs (workspace_id, person_profile_id, business_relevance_passed)
                      values ('10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', true)$$,
                    '42501', 'clients cannot create research jobs directly');
select tests.throws($$update public.comments set is_business_relevant = false$$, '42501', 'clients cannot edit comments directly');
select tests.throws($$update public.social_identities set match_status = 'Unmatched'$$, '42501', 'clients cannot edit identities directly');
select tests.throws($$select * from private.integration_secrets$$, '42501', 'clients cannot read integration secrets');
select tests.throws($$select * from audit.audit_log$$, '42501', 'clients cannot read the raw audit log');
select tests.throws($$select private.notify_members('10000000-0000-0000-0000-000000000001', 'system', 't', 'd', '/')$$, '42501', 'clients cannot call private.notify_members');
select tests.as_user('00000000-0000-0000-0000-00000000000c');   -- reviewer
select tests.throws($$select public.link_social_identity('30000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001')$$,
                    '42501', 'reviewer cannot link identities (analyst+ only)');
select tests.as_postgres();

-- ============================================================ 4. constraints
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
                      values ('10000000-0000-0000-0000-000000000001', 'Instagram', 'YouTube Interview', 't', 'https://y.example', 'mix', 'a')$$,
                    '23514', 'platform and source type must match');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
                      values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 'dup', 'https://youtube.com/watch?v=a1', 'yt-a1', 'Channeliam')$$,
                    '23505', 'the same platform content cannot be added twice');
select tests.throws($$insert into public.companies (workspace_id, name, website) values ('10000000-0000-0000-0000-000000000001', 'Acme again', 'HTTPS://ACME.EXAMPLE')$$,
                    '23505', 'company websites are unique per workspace (case-insensitive)');
select tests.throws($$insert into public.content_sources (workspace_id, platform, source_type, title, url, external_content_id, account_name)
                      values ('10000000-0000-0000-0000-000000000001', 'YouTube', 'YouTube Interview', 't', 'javascript:alert(1)', 'js', 'a')$$,
                    '23514', 'URLs must be http(s)');
select tests.as_postgres();
select tests.throws($$insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, comment_text, published_at)
                      values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'reply', 'r-x', 'x', now())$$,
                    '23514', 'a reply needs a parent');
select tests.throws($$insert into public.comments (workspace_id, content_source_id, social_identity_id, interaction_type, external_comment_id, comment_text, published_at, processing_status)
                      values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'comment', 'c-x', 'x', now(), 'Classified')$$,
                    '23514', 'a classified comment needs its classification');
select tests.throws($$update public.person_profiles set intelligence_summary = '{"oops": 1}' where id = '40000000-0000-0000-0000-000000000001'$$,
                    '23514', 'intelligence summary must have the expected shape');
select tests.throws($$insert into public.ai_analyses (workspace_id, target_type, comment_id, task, provider, model, prompt_version, status)
                      values ('10000000-0000-0000-0000-000000000001', 'comment', '50000000-0000-0000-0000-000000000001', 'profile_research', 'p', 'm', 'v1', 'succeeded')$$,
                    '23514', 'AI task must match its target');
select tests.throws($$insert into public.notifications (workspace_id, recipient_id, category, title, description, link_path)
                      values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'system', 't', 'd', 'https://evil.example')$$,
                    '23514', 'notification links are in-app paths only');
select tests.throws($$update public.integrations set config = '{"access_token": "x"}' where workspace_id = '10000000-0000-0000-0000-000000000001' and provider = 'youtube'$$,
                    '23514', 'integration config cannot hold tokens');
select tests.throws($$update public.workspaces set require_human_verification_before_crm = false where id = '10000000-0000-0000-0000-000000000001'$$,
                    '23514', 'human verification before CRM cannot be switched off, even by the database owner');
select tests.throws($$update public.workspaces set block_auto_merge_by_name = false where id = '10000000-0000-0000-0000-000000000001'$$,
                    '23514', 'the no-auto-merge-by-name rule cannot be switched off');
select tests.rows($$select count(*) from public.integrations where workspace_id = '10000000-0000-0000-0000-000000000001' and status = 'Not Configured'$$,
                  6, 'each workspace starts with one Not Configured row per provider (6)');

-- ============================================================ 5. AI cannot verify; no automatic merging
select tests.as_service();   -- the AI pipeline / Edge Functions
select tests.throws($$update public.profile_evidence set verification_status = 'human_verified' where id = '60000000-0000-0000-0000-000000000001'$$,
                    '42501', 'AI/service role cannot verify evidence');
select tests.throws($$update public.person_profiles set verification_status = 'human_verified', verified_at = now() where id = '40000000-0000-0000-0000-000000000001'$$,
                    '42501', 'AI/service role cannot verify a profile');
select tests.throws($$insert into public.person_profiles (workspace_id, full_name, verification_status, verified_at) values ('10000000-0000-0000-0000-000000000001', 'Born Verified', 'human_verified', now())$$,
                    '42501', 'a profile cannot be created as verified');
select tests.throws($$insert into public.profile_evidence (workspace_id, person_profile_id, attribute_name, extracted_value, evidence_url, source_type, confidence, origin, verification_status, reviewed_at)
                      values ('10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'a', 'b', 'https://x.example', 'Company websites', 90, 'ai_inference', 'human_verified', now())$$,
                    '42501', 'evidence cannot be created as verified');
select tests.throws($$insert into public.profile_evidence (workspace_id, person_profile_id, attribute_name, extracted_value, evidence_url, source_type, confidence, origin, created_by)
                      values ('10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'a', 'b', 'https://x.example', 'Company websites', 90, 'ai_inference', '00000000-0000-0000-0000-00000000000e')$$,
                    '23514', 'AI evidence cannot claim a human author');
select tests.throws($$update public.profile_evidence set origin = 'human_verified' where id = '60000000-0000-0000-0000-000000000001'$$,
                    '42501', 'evidence provenance is immutable');
select tests.throws($$update public.company_leadership_evidence set verification_status = 'human_verified', reviewed_at = now()$$,
                    '42501', 'AI/service role cannot verify leadership evidence');
select tests.throws($$update public.social_identities set match_status = 'Confirmed', person_profile_id = '40000000-0000-0000-0000-000000000001'
                      where id = '30000000-0000-0000-0000-000000000002'$$,
                    '42501', 'the pipeline cannot link an identity to a person by itself (no auto-merge)');
select tests.lives($$update public.social_identities set match_status = 'Potential', candidate_profile_id = '40000000-0000-0000-0000-000000000001',
                     match_note = 'Same display name — needs human review' where id = '30000000-0000-0000-0000-000000000002'$$,
                   'the pipeline may only SUGGEST a match (Potential)');
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000001', 'Approved')$$, null, 'service role cannot call review_profile');
select tests.as_postgres();
select tests.rows($$select count(*) from public.person_profiles where full_name = 'Asha Rao'$$, 2, 'two people with the same name stay two profiles');

-- ============================================================ 6. identity resolution (human decision)
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.link_social_identity('30000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Potential')$$,
                    '22023', 'link mode must be Confirmed or Manually linked');
select tests.lives($$select public.link_social_identity('30000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Confirmed')$$,
                   'analyst links an identity to a profile');
select tests.lives($$select public.link_social_identity('30000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000003')$$,
                   'analyst links the second identity');
select tests.as_postgres();
select tests.rows($$select count(*) from public.social_identities where id = '30000000-0000-0000-0000-000000000001'
                    and match_status = 'Confirmed' and person_profile_id = '40000000-0000-0000-0000-000000000001'
                    and matched_by = '00000000-0000-0000-0000-00000000000e'$$, 1, 'link records who decided');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.rows($$select total_comments from public.v_person_profiles where id = '40000000-0000-0000-0000-000000000001'$$, 1, 'profile view counts the linked comments');
select tests.lives($$select public.unlink_social_identity('30000000-0000-0000-0000-000000000002')$$, 'analyst can reject a suggested match');
select tests.rows($$select count(*) from public.social_identities where id = '30000000-0000-0000-0000-000000000002' and match_status = 'Unmatched'$$,
                  1, 'unlinked identity is Unmatched');

-- ============================================================ 7. comments
select tests.as_user('00000000-0000-0000-0000-00000000000c');   -- reviewer
select tests.lives($$select public.set_comment_relevance('50000000-0000-0000-0000-000000000001', false)$$, 'reviewer marks a comment not relevant');
select tests.rows($$select count(*) from public.comments where id = '50000000-0000-0000-0000-000000000001'
                    and processing_status = 'Filtered Out' and business_intent = 'None' and not is_business_relevant$$, 1, 'not relevant → Filtered Out, intent None');
select tests.lives($$select public.set_comment_relevance('50000000-0000-0000-0000-000000000001', true)$$, 'reviewer marks it relevant again');
select tests.rows($$select count(*) from public.comments where id = '50000000-0000-0000-0000-000000000001'
                    and processing_status = 'Reviewed' and business_intent = 'Medium' and is_business_relevant$$, 1, 'relevant → Reviewed, intent Medium');
select tests.throws($$select public.set_comment_relevance('50000000-0000-0000-0000-000000000002', true)$$, '55000', 'unclassified comments cannot be overridden');

-- ============================================================ 8. research jobs: one active per profile, limits, retry
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.lives($$select public.enqueue_profile_research('40000000-0000-0000-0000-000000000001')$$, 'analyst queues research');
select tests.ok((select public.enqueue_profile_research('40000000-0000-0000-0000-000000000001'))
                = (select id from public.research_jobs where person_profile_id = '40000000-0000-0000-0000-000000000001'),
                'a second request returns the existing active job');
select tests.rows($$select count(*) from public.research_jobs where person_profile_id = '40000000-0000-0000-0000-000000000001'
                    and status in ('Research pending', 'Research running')$$, 1, 'only one active job per profile');
select tests.rows($$select count(*) from public.research_job_events$$, 1, 'the queued job has one history entry');
select tests.throws($$select public.retry_research_job((select id from public.research_jobs limit 1))$$, '55000', 'an active job cannot be retried');
select tests.as_service();
select tests.throws($$insert into public.research_jobs (workspace_id, person_profile_id, business_relevance_passed)
                      values ('10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', true)$$,
                    '23505', 'even the worker cannot start a second active job (unique index)');
select tests.throws($$update public.research_jobs set status = 'Research failed'$$, '23514', 'a failed job must record its error');
select tests.lives($$update public.research_jobs set status = 'Research failed', last_error = 'timeout', finished_at = now()$$, 'worker records a failure');
select tests.throws($$update public.research_job_events set message = 'rewritten'$$, '42501', 'research history is append-only');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.lives($$select public.retry_research_job((select id from public.research_jobs limit 1))$$, 'analyst retries a failed job');
select tests.rows($$select count(*) from public.research_jobs where status = 'Research pending' and last_error = 'timeout'$$, 1, 'retry re-queues the same job');
select tests.rows($$select count(*) from public.research_job_events$$, 2, 'retry is recorded in history');
select tests.as_postgres();
update public.workspaces set ai_daily_research_limit = 1 where id = '10000000-0000-0000-0000-000000000001';
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.enqueue_profile_research('40000000-0000-0000-0000-000000000002')$$, '54000', 'the daily research limit is enforced');
select tests.as_postgres();
update public.workspaces set ai_daily_research_limit = 50 where id = '10000000-0000-0000-0000-000000000001';

-- ============================================================ 9. verification workflow + separation of duties (D2)
select tests.as_user('00000000-0000-0000-0000-00000000000e');   -- N supplied E2 (P2's evidence)
select tests.throws($$select public.verify_evidence('60000000-0000-0000-0000-000000000002', 'human_verified')$$, '42501', 'analyst cannot verify evidence they supplied');
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000002', 'Approved')$$, '42501', 'analyst cannot approve a profile with their own evidence');
select tests.throws($$select public.review_profile('40000000-0000-0000-0000-000000000002', 'Rejected')$$, '42501', 'analyst cannot reject a profile with their own evidence');
select tests.throws($$select public.verify_evidence('60000000-0000-0000-0000-000000000001', 'awaiting_review')$$, '22023', 'evidence decisions are verify / reject / uncertain');
select tests.as_user('00000000-0000-0000-0000-000000000003');   -- M, another analyst
select tests.lives($$select public.verify_evidence('60000000-0000-0000-0000-000000000002', 'human_verified')$$, 'a different analyst can verify it');
select tests.rows($$select count(*) from public.profile_evidence where id = '60000000-0000-0000-0000-000000000002'
                    and verification_status = 'human_verified' and reviewed_by = '00000000-0000-0000-0000-000000000003' and origin = 'user_supplied'$$,
                  1, 'evidence records its reviewer and keeps its origin');

select tests.as_user('00000000-0000-0000-0000-00000000000c');   -- R reviewer (no MFA needed for reviewers)
select tests.ok((select public.review_profile('40000000-0000-0000-0000-000000000001', 'Approved', 'Checked leadership page')) = 'human_verified',
                'reviewer approves P1');
select tests.rows($$select count(*) from public.person_profiles where id = '40000000-0000-0000-0000-000000000001'
                    and verification_status = 'human_verified' and verified_by = '00000000-0000-0000-0000-00000000000c' and verified_at is not null$$,
                  1, 'profile records who verified it');
select tests.rows($$select count(*) from public.profile_evidence where id = '60000000-0000-0000-0000-000000000001'
                    and verification_status = 'human_verified' and origin = 'ai_inference' and reviewed_by = '00000000-0000-0000-0000-00000000000c'$$,
                  1, 'approval verifies awaiting evidence but keeps the AI origin');
select tests.rows($$select count(*) from public.verification_events where person_profile_id = '40000000-0000-0000-0000-000000000001'
                    and action = 'Approved' and previous_status = 'awaiting_review' and new_status = 'human_verified'$$, 1, 'approval is in verification history');
select tests.rows($$select count(*) from public.notifications where category = 'verification'$$, 0, 'the reviewer gets no notification about their own action');
select tests.lives($$select public.verify_leadership_evidence('61000000-0000-0000-0000-000000000001', 'human_verified')$$, 'reviewer verifies a leadership claim');
select tests.rows($$select count(*) from public.v_verification_queue where id = '40000000-0000-0000-0000-000000000001'$$, 0, 'a verified profile leaves the verification queue');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.ok((select count(*) from public.notifications where category = 'verification') >= 1, 'other members are notified of the decision');
select tests.as_service();
select tests.throws($$update public.verification_events set note = 'rewritten'$$, '42501', 'verification history cannot be edited');
select tests.throws($$delete from public.verification_events$$, '42501', 'verification history cannot be deleted');

-- Profile edits are logged automatically.
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.lives($$update public.person_profiles set designation = 'Founder & CEO' where id = '40000000-0000-0000-0000-000000000001'$$, 'analyst edits a profile field');
select tests.rows($$select count(*) from public.verification_events where person_profile_id = '40000000-0000-0000-0000-000000000001'
                    and action = 'Edited' and changed_fields = array['designation'] and reviewer_id = '00000000-0000-0000-0000-00000000000e'$$,
                  1, 'the edit is logged with the changed field');

-- ============================================================ 10. leads: human verification required; scores from the profile
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.lives($$select * from public.create_or_get_lead('40000000-0000-0000-0000-000000000002')$$, 'analyst promotes unverified P2');
select tests.rows($$select count(*) from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000002'
                    and status = 'Awaiting Verification' and priority = 'C'$$, 1, 'an unverified profile gives an Awaiting Verification lead');
select tests.rows($$select count(*) from public.lead_notes where author_id is null$$, 1, 'promotion adds a system note');
select tests.ok((select not created from public.create_or_get_lead('40000000-0000-0000-0000-000000000002')), 'promoting again returns the same lead');
select tests.throws($$update public.qualified_leads set status = 'Qualified' where person_profile_id = '40000000-0000-0000-0000-000000000002'$$,
                    '23514', 'a lead cannot be Qualified without a human-verified profile');
select tests.throws($$update public.qualified_leads set status = 'Converted' where person_profile_id = '40000000-0000-0000-0000-000000000002'$$,
                    '23514', 'a lead cannot be Converted without a human-verified profile');
select tests.throws($$update public.qualified_leads set crm_sync_status = 'Approved for CRM'$$, '42501', 'clients cannot change CRM status directly');
select tests.throws($$update public.qualified_leads set assigned_to = '00000000-0000-0000-0000-00000000000b'$$, '23514', 'leads can only be assigned to workspace members');
select tests.lives($$select * from public.create_or_get_lead('40000000-0000-0000-0000-000000000001')$$, 'analyst promotes verified P1');
select tests.rows($$select count(*) from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'
                    and status = 'Qualified' and priority = 'A'$$, 1, 'a verified profile gives a Qualified priority-A lead');
select tests.lives($$insert into public.lead_notes (workspace_id, lead_id, content)
                     select workspace_id, id, 'Called, follow up next week' from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'$$,
                   'analyst adds a lead note');
select tests.throws($$update public.lead_notes set content = 'x'$$, null, 'lead notes cannot be edited');
select tests.as_service();
update public.person_profiles set opportunity_score = 77 where id = '40000000-0000-0000-0000-000000000001';
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.rows($$select opportunity_score from public.v_qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'$$,
                  77, 'lead scores always come from the profile');

-- CRM approval
select tests.throws($$select * from public.approve_lead_for_crm((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'))$$,
                    '42501', 'analysts cannot approve CRM transfer');
select tests.as_user('00000000-0000-0000-0000-00000000000c');
select tests.throws($$select * from public.approve_lead_for_crm((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000002'))$$,
                    '23514', 'CRM approval needs a human-verified profile');
select tests.ok((select crm_sync_status from public.approve_lead_for_crm((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001')))
                = 'Approved for CRM', 'reviewer approves P1 lead for CRM');
select tests.rows($$select count(*) from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'
                    and crm_approved_by = '00000000-0000-0000-0000-00000000000c' and crm_approved_at is not null$$, 1, 'approval records the approver');
-- Now verify P2 (a reviewer may; N could not) → its lead becomes Qualified; duplicate is detected, not merged.
select tests.lives($$select public.review_profile('40000000-0000-0000-0000-000000000002', 'Approved')$$, 'reviewer approves P2');
select tests.rows($$select count(*) from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000002' and status = 'Qualified'$$,
                  1, 'approval moves Awaiting Verification leads to Qualified');
select tests.ok((select crm_sync_status from public.approve_lead_for_crm((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000002')))
                = 'Duplicate Detected', 'same name + company as an approved lead is flagged as a duplicate');
select tests.rows($$select count(*) from public.person_profiles where full_name = 'Asha Rao'$$, 2, 'duplicate detection does not merge the people');
select tests.lives($$select public.link_lead_to_crm_contact((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000002'), 'CRM-1')$$,
                   'reviewer resolves the duplicate by linking the existing CRM contact');
select tests.throws($$select public.link_lead_to_crm_contact((select id from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'), 'CRM-1')$$,
                    '23505', 'one CRM contact cannot be linked to two leads');
select tests.as_service();
select tests.throws($$update public.qualified_leads set crm_sync_status = 'Approved for CRM', crm_approved_at = now(), crm_approved_by = '00000000-0000-0000-0000-00000000000c'
                      where person_profile_id = '40000000-0000-0000-0000-000000000002'$$, '42501', 'the service role cannot approve on a person''s behalf');
-- Losing verification moves leads back automatically.
select tests.as_user('00000000-0000-0000-0000-00000000000c');
select tests.lives($$select public.review_profile('40000000-0000-0000-0000-000000000001', 'Marked Uncertain', 'Conflicting sources')$$, 'reviewer marks P1 uncertain');
select tests.rows($$select count(*) from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000001'
                    and status = 'Awaiting Verification' and crm_sync_status = 'Pending Approval' and crm_approved_by is null$$,
                  1, 'an unverified profile''s lead loses Qualified status and CRM approval');
select tests.lives($$select public.review_profile('40000000-0000-0000-0000-000000000002', 'Rejected')$$, 'reviewer rejects P2');
select tests.rows($$select count(*) from public.qualified_leads where person_profile_id = '40000000-0000-0000-0000-000000000002' and status = 'Rejected'$$,
                  1, 'rejecting a profile rejects its lead');
select tests.lives($$select public.review_profile('40000000-0000-0000-0000-000000000001', 'Requested Research')$$, 'reviewer requests more research');
select tests.rows($$select count(*) from public.research_jobs where person_profile_id = '40000000-0000-0000-0000-000000000001'
                    and status in ('Research pending', 'Research running')$$, 1, 'requesting research reuses the active job (still one)');

-- ============================================================ 11. notes, notifications
select tests.as_user('00000000-0000-0000-0000-00000000000c');
select tests.lives($$select public.add_research_note('Found the company page', '40000000-0000-0000-0000-000000000001', null, 'https://acme.example/about')$$,
                   'reviewer adds a research note with a URL');
select tests.rows($$select count(*) from public.profile_evidence where origin = 'user_supplied' and created_by = '00000000-0000-0000-0000-00000000000c'
                    and verification_status = 'awaiting_review'$$, 1, 'a note with a URL becomes evidence awaiting review');
select tests.throws($$select public.add_research_note('x', null, null, null)$$, '22023', 'a note needs exactly one target');
select tests.throws($$select public.add_research_note('x', '40000000-0000-0000-0000-000000000001', null, 'ftp://x')$$, '22023', 'note URLs must be http(s)');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.ok((select public.mark_notifications_read('10000000-0000-0000-0000-000000000001')) > 0, 'owner marks their notifications read');
select tests.rows($$select count(*) from public.notifications where read_at is null$$, 0, 'none left unread');
select tests.throws($$update public.notifications set title = 'x'$$, '42501', 'only read_at can be changed');
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.rows($$select count(*) from public.notifications$$, 0, 'B sees no ws1 notifications');
select tests.ok((select public.mark_notifications_read('10000000-0000-0000-0000-000000000001')) = 0, 'B cannot mark ws1 notifications');
select tests.as_postgres();
update public.workspaces set verification_alerts_enabled = false where id = '10000000-0000-0000-0000-000000000001';
create temp table _notif_before on commit drop as select count(*) as n from public.notifications;
grant select on _notif_before to authenticated;
select tests.as_user('00000000-0000-0000-0000-00000000000c');
select tests.lives($$select public.review_profile('40000000-0000-0000-0000-000000000001', 'Marked Uncertain')$$, 'review with alerts switched off');
select tests.as_postgres();
select tests.ok((select count(*) from public.notifications) = (select n from _notif_before), 'verification alerts honour the workspace setting');

-- ============================================================ 12. audit
select tests.rows($$select count(*) from audit.audit_log where table_name = 'person_profiles' and action = 'review_profile'$$, 6,
                  'workflow changes are audited under the function name');
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select * from public.get_audit_log('10000000-0000-0000-0000-000000000001')$$, '42501', 'analysts cannot read the audit log');
select tests.lives($$select public.log_export('10000000-0000-0000-0000-000000000001', 'comments', 12)$$, 'members can record an export');
select tests.throws($$select public.log_export('10000000-0000-0000-0000-000000000001', 'secrets', 1)$$, '22023', 'export entity is validated');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select tests.throws($$select * from public.get_audit_log('10000000-0000-0000-0000-000000000001')$$, '42501', 'owner needs MFA for the audit log');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.ok((select count(*) from public.get_audit_log('10000000-0000-0000-0000-000000000001')) > 10, 'owner with MFA reads the audit log');
select tests.rows($$select count(*) from public.get_audit_log('10000000-0000-0000-0000-000000000001') where action = 'export'$$, 1, 'exports appear in the audit log');
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.throws($$select * from public.get_audit_log('10000000-0000-0000-0000-000000000001')$$, '42501', 'another workspace''s owner cannot read it');

-- ============================================================ 13. erasure (DPDP)
select tests.as_user('00000000-0000-0000-0000-00000000000e');
select tests.throws($$select public.erase_person('40000000-0000-0000-0000-000000000003')$$, '42501', 'analysts cannot erase people');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.ok((select (public.erase_person('40000000-0000-0000-0000-000000000003') ->> 'comments')::int) = 1, 'owner erases a person and their comments');
select tests.as_postgres();
select tests.rows($$select count(*) from public.person_profiles where id = '40000000-0000-0000-0000-000000000003'$$, 0, 'profile is gone');
select tests.rows($$select count(*) from public.social_identities where id = '30000000-0000-0000-0000-000000000003'$$, 0, 'identity is gone');
select tests.rows($$select count(*) from public.comments where id = '50000000-0000-0000-0000-000000000003'$$, 0, 'comments are gone');
select tests.rows($$select count(*) from audit.audit_log where record_id in ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003')
                    and action <> 'erase_person' and (old_data is not null or new_data is not null)$$, 0, 'audit entries keep no personal data');
select tests.rows($$select count(*) from audit.audit_log where action = 'erase_person' and table_name = 'person_profiles' and new_data ? 'comments'$$, 1, 'the erasure itself is audited (counts only)');

-- ============================================================ 14. function / object permissions
select tests.rows($$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname in ('public', 'private', 'audit') and has_function_privilege('anon', p.oid, 'execute')$$,
                  0, 'anon can execute no function');
select tests.rows($$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname in ('public', 'private', 'audit') and p.prosecdef
                      and not coalesce(p.proconfig::text[] @> array['search_path=""'], false)$$,
                  0, 'every SECURITY DEFINER function pins search_path to empty');
select tests.rows($$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname in ('private', 'audit') and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
                      and p.proname not in ('is_member', 'has_role', 'current_role', 'is_admin', 'is_owner', 'shares_workspace', 'can_act')$$,
                  0, 'clients can call only the yes/no RLS helpers among private definer functions');
select tests.rows($$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity$$, 0, 'RLS is on for every public table');
select tests.rows($$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where n.nspname = 'public' and c.relkind = 'v'
                      and not coalesce(c.reloptions @> array['security_invoker=true'], false)$$, 0, 'every public view is security_invoker');
select tests.rows($$select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_schema in ('public', 'private', 'audit')$$,
                  0, 'anon holds no table privileges');
select tests.rows($$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where n.nspname = 'public' and c.relkind = 'r' and c.relname in (
                      'content_sources','social_identities','comments','companies','person_profiles','profile_evidence',
                      'company_leadership_evidence','research_notes','ai_analyses','research_jobs','research_job_events',
                      'qualified_leads','lead_notes','verification_events','notifications','integrations','ingestion_runs')$$,
                  17, 'all 17 Audience Intelligence tables exist');

-- ============================================================ 15. history survives except through cascades
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.lives($$select public.review_profile('40000000-0000-0000-0000-000000000009', 'Approved')$$, 'B reviews in ws2');
select tests.as_postgres();
select tests.lives($$delete from public.workspaces where id = '10000000-0000-0000-0000-000000000002'$$, 'deleting a workspace cascades through append-only history');
select tests.rows($$select count(*) from public.verification_events where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'ws2 history removed with the workspace');
select tests.rows($$select count(*) from public.verification_events where workspace_id = '10000000-0000-0000-0000-000000000001'$$, 7, 'ws1 history untouched');

select tests.finish();
