-- Tests for migration 0003: identity, workspaces, membership, invitations, retention.
-- Fixture users are inserted the way Supabase Auth does it (as supabase_auth_admin).

-- ---------------------------------------------------------------- structure / RLS
select tests.rows($$select count(*) from pg_tables where schemaname = 'public'
                    and tablename in ('user_profiles','workspaces','workspace_members',
                                      'workspace_invitations','workspace_retention_policies')$$,
                  5, 'all five 0003 tables exist');

select tests.rows($$select count(*) from pg_tables where schemaname = 'public' and not rowsecurity$$,
                  0, 'RLS is enabled on every table in public');

select tests.rows($$select count(*) from information_schema.role_table_grants
                    where grantee = 'anon' and table_schema in ('public','private','audit')$$,
                  0, 'anon has no privileges on any table');

-- ---------------------------------------------------------------- auth trigger
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'owner.a@example.com', now(), '{"full_name":"Owner A"}'),
  ('00000000-0000-0000-0000-00000000000b', 'second.b@example.com', now(), '{}');
reset role;

select tests.ok((select full_name from public.user_profiles where id = '00000000-0000-0000-0000-00000000000a') = 'Owner A',
                'new auth user gets a user_profile with full_name from metadata');
select tests.ok((select full_name from public.user_profiles where id = '00000000-0000-0000-0000-00000000000b') = 'second.b',
                'without a name, full_name falls back to the email local part');

-- ---------------------------------------------------------------- workspaces + retention
insert into public.workspaces (id, name, slug, created_by)
values ('10000000-0000-0000-0000-000000000001', 'Channeliam', 'channeliam', '00000000-0000-0000-0000-00000000000a');
insert into public.workspace_members (workspace_id, user_id, role)
values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner');

select tests.rows($$select count(*) from public.workspace_retention_policies
                    where workspace_id = '10000000-0000-0000-0000-000000000001'$$,
                  7, 'a new workspace gets 7 default retention policies (D15)');
select tests.ok((select retention_days from public.workspace_retention_policies
                 where workspace_id = '10000000-0000-0000-0000-000000000001' and category = 'audit_log') = 730,
                'audit log default retention is 24 months');
select tests.rows($$select count(*) from public.workspace_retention_policies where legal_reviewed_at is not null$$,
                  0, 'default retention policies are flagged as not yet legally reviewed');
select tests.throws($$update public.workspace_retention_policies set retention_days = 365
                      where workspace_id = '10000000-0000-0000-0000-000000000001' and category = 'audit_log'$$,
                    '23514', 'audit log retention cannot go below 730 days');

select tests.throws($$insert into public.workspaces (name, slug) values ('Bad', 'Bad Slug')$$, '23514', 'invalid slug rejected');
select tests.throws($$insert into public.workspaces (name, slug) values ('Upper', 'CHANNELIAM')$$, '23514', 'uppercase slugs rejected (slugs are lowercase only)');
select tests.throws($$insert into public.workspaces (name, slug) values ('Dup', 'channeliam')$$, '23505', 'duplicate slug rejected');
select tests.throws($$update public.workspaces set min_business_relevance_for_research = 101$$, '23514', 'thresholds limited to 0-100');
select tests.ok((select is_demo = false and require_human_verification_before_crm and block_auto_merge_by_name
                        and block_duplicate_crm_transfer
                 from public.workspaces where id = '10000000-0000-0000-0000-000000000001'),
                'safety rules default to ON and is_demo defaults to false');

-- updated_at trigger
update public.workspaces set updated_at = now() - interval '1 day' where id = '10000000-0000-0000-0000-000000000001';
select tests.ok((select updated_at < now() - interval '1 hour' from public.workspaces where id = '10000000-0000-0000-0000-000000000001') = false,
                'updated_at is maintained by trigger');

-- ---------------------------------------------------------------- invitations
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role, invited_by)
                      values ('10000000-0000-0000-0000-000000000001', 'x@example.com', 'owner', '00000000-0000-0000-0000-00000000000a')$$,
                    '23514', 'invitations cannot grant the owner role');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role, invited_by)
                      values ('10000000-0000-0000-0000-000000000001', 'not-an-email', 'viewer', '00000000-0000-0000-0000-00000000000a')$$,
                    '23514', 'invitation email is validated');
insert into public.workspace_invitations (workspace_id, email, role, invited_by)
values ('10000000-0000-0000-0000-000000000001', 'Guest@Example.com', 'viewer', '00000000-0000-0000-0000-00000000000a');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role, invited_by)
                      values ('10000000-0000-0000-0000-000000000001', 'guest@example.com', 'analyst', '00000000-0000-0000-0000-00000000000a')$$,
                    '23505', 'only one open invitation per email (case-insensitive)');

-- ---------------------------------------------------------------- last-owner protection
select tests.throws($$delete from public.workspace_members where user_id = '00000000-0000-0000-0000-00000000000a'$$,
                    '23514', 'the last owner cannot be removed');
select tests.throws($$update public.workspace_members set role = 'admin' where user_id = '00000000-0000-0000-0000-00000000000a'$$,
                    '23514', 'the last owner cannot be demoted');
select tests.throws($$delete from auth.users where id = '00000000-0000-0000-0000-00000000000a'$$,
                    '23514', 'deleting the auth user of the last owner is blocked');

insert into public.workspace_members (workspace_id, user_id, role)
values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'owner');
select tests.lives($$update public.workspace_members set role = 'admin' where user_id = '00000000-0000-0000-0000-00000000000a'$$,
                   'an owner can be demoted when another owner exists');

select tests.lives($$delete from public.workspaces where id = '10000000-0000-0000-0000-000000000001'$$,
                   'deleting a workspace cascades its members, invitations and policies');
select tests.rows($$select (select count(*) from public.workspace_members) + (select count(*) from public.workspace_invitations)
                          + (select count(*) from public.workspace_retention_policies)$$,
                  0, 'no orphan rows after workspace deletion');

select * from tests.finish();
