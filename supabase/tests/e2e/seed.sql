-- TEST-ONLY seed for the local e2e stack (supabase/tests/e2e). Never run against Supabase.
-- Same fixtures as the database tests (two tenants, all five roles) plus an empty workspace.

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


-- e2e additions -------------------------------------------------------------
-- X: viewer in ws1 and owner of an EMPTY workspace ws3 (workspace switching + empty state).
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000044', 'switcher.x@example.com', now());
reset role;
insert into public.workspaces (id, name, slug) values ('10000000-0000-0000-0000-000000000003', 'Empty Workspace', 'empty-workspace');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000044', 'viewer'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000044', 'owner');

update public.user_profiles set full_name = case id
  when '00000000-0000-0000-0000-00000000000a' then 'Owner A'
  when '00000000-0000-0000-0000-00000000000d' then 'Admin D'
  when '00000000-0000-0000-0000-00000000000e' then 'Analyst N'
  when '00000000-0000-0000-0000-000000000003' then 'Analyst M'
  when '00000000-0000-0000-0000-00000000000c' then 'Reviewer R'
  when '00000000-0000-0000-0000-00000000000f' then 'Viewer V'
  when '00000000-0000-0000-0000-00000000000b' then 'Owner B'
  when '00000000-0000-0000-0000-000000000044' then 'Switcher X'
  else full_name end;

-- Unread notifications: two for the reviewer in ws1, one for owner B in ws2.
insert into public.notifications (workspace_id, recipient_id, category, title, description, link_path) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'verification', 'E2E: profile awaiting review', 'Asha Rao needs review.', '/verification'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'lead', 'E2E: lead update', 'A lead changed.', '/leads'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'system', 'E2E: other tenant notice', 'Only owner B sees this.', '/dashboard');
