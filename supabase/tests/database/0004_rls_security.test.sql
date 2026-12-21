-- Security tests for migration 0004: workspace isolation, RLS, roles, MFA (D21),
-- column-level grants, invitations (D1) and membership rules (D2).
-- Every client call runs as `authenticated` (or `anon`) with JWT claims set the way
-- PostgREST does, so RLS and grants are exercised exactly as in production.

-- ============================================================ fixtures (as postgres)
set local role supabase_auth_admin;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'owner.a@example.com',   now()),  -- A: owner  ws1
  ('00000000-0000-0000-0000-00000000000d', 'admin.d@example.com',   now()),  -- D: admin  ws1
  ('00000000-0000-0000-0000-00000000000e', 'analyst.n@example.com', now()),  -- N: analyst ws1
  ('00000000-0000-0000-0000-00000000000f', 'viewer.v@example.com',  now()),  -- V: viewer ws1
  ('00000000-0000-0000-0000-00000000000b', 'owner.b@example.com',   now()),  -- B: owner  ws2
  ('00000000-0000-0000-0000-000000000001', 'guest@example.com',     now()),  -- G: invited
  ('00000000-0000-0000-0000-000000000002', 'unconfirmed@example.com', null); -- U: email not confirmed
reset role;

select tests.as_service();
select tests.ok(public.create_workspace('Bootstrap', 'bootstrap', '00000000-0000-0000-0000-000000000002') is not null,
                'service_role can bootstrap a workspace via create_workspace');
select tests.as_postgres();
select tests.rows($$select count(*) from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
                    where w.slug = 'bootstrap' and m.role = 'owner' and m.user_id = '00000000-0000-0000-0000-000000000002'$$,
                  1, 'create_workspace makes the given user the owner');
delete from public.workspaces where slug = 'bootstrap';

insert into public.workspaces (id, name, slug) values
  ('10000000-0000-0000-0000-000000000001', 'Channeliam', 'channeliam'),
  ('10000000-0000-0000-0000-000000000002', 'Other Tenant', 'other-tenant');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'admin'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'analyst'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000f', 'viewer'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'owner');
insert into public.workspace_invitations (workspace_id, email, role, invited_by) values
  ('10000000-0000-0000-0000-000000000002', 'secret.invite@example.com', 'viewer', '00000000-0000-0000-0000-00000000000b');

-- ============================================================ 1. anon gets nothing
select tests.as_anon();
select tests.throws($$select * from public.workspaces$$,          '42501', 'anon: cannot read workspaces');
select tests.throws($$select * from public.user_profiles$$,       '42501', 'anon: cannot read user_profiles');
select tests.throws($$select * from public.workspace_members$$,   '42501', 'anon: cannot read workspace_members');
select tests.throws($$select * from public.workspace_invitations$$, '42501', 'anon: cannot read invitations');
select tests.throws($$select * from public.my_workspaces()$$,      '42501', 'anon: cannot call RPCs');
select tests.throws($$select private.is_member('10000000-0000-0000-0000-000000000001')$$, '42501', 'anon: cannot reach private helpers');
select tests.as_postgres();

-- ============================================================ 2. workspace isolation
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.rows($$select count(*) from public.workspaces$$, 1, 'A sees only her own workspace');
select tests.rows($$select count(*) from public.workspaces where id = '10000000-0000-0000-0000-000000000002'$$, 0, 'A cannot see workspace 2 by id');
select tests.rows($$select count(*) from public.workspace_members where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'A cannot see workspace 2 members');
select tests.rows($$select count(*) from public.workspace_retention_policies where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'A cannot see workspace 2 retention policies');
select tests.rows($$select count(*) from public.workspace_invitations where workspace_id = '10000000-0000-0000-0000-000000000002'$$, 0, 'A cannot see workspace 2 invitations');
select tests.rows($$select count(*) from public.user_profiles where id = '00000000-0000-0000-0000-00000000000b'$$, 0, 'A cannot see the profile of a user in another workspace');
select tests.rows($$select count(*) from public.user_profiles$$, 4, 'A sees exactly the 4 people in her workspace');
select tests.rows($$with u as (update public.workspaces set name = 'hijacked' where id = '10000000-0000-0000-0000-000000000002' returning 1) select count(*) from u$$,
                  0, 'A cannot update workspace 2');
select tests.throws($$select * from public.list_workspace_members('10000000-0000-0000-0000-000000000002')$$, '42501', 'A cannot list workspace 2 members via RPC');
select tests.throws($$select public.set_member_role('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'viewer')$$, '42501', 'A cannot change roles in workspace 2');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000002', 'x@example.com', 'viewer')$$,
                    '42501', 'A cannot invite people into workspace 2');
select tests.rows($$select count(*) from public.my_workspaces()$$, 1, 'my_workspaces lists only A''s workspace');

select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.rows($$select count(*) from public.workspaces$$, 1, 'B sees only his own workspace');
select tests.rows($$select count(*) from public.workspace_members$$, 1, 'B sees only his own workspace members');

select tests.as_user('00000000-0000-0000-0000-000000000001', 'aal2');
select tests.rows($$select count(*) from public.workspaces$$, 0, 'a signed-in user with no membership sees no workspaces');
select tests.rows($$select count(*) from public.user_profiles$$, 1, 'a user with no membership sees only their own profile');
select tests.as_postgres();
select tests.ok((select name from public.workspaces where id = '10000000-0000-0000-0000-000000000002') = 'Other Tenant', 'workspace 2 is unchanged');

-- ============================================================ 3. roles + MFA on settings
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal1');
select tests.rows($$with u as (update public.workspaces set name = 'x' returning 1) select count(*) from u$$, 0, 'admin without MFA (aal1) cannot change settings (D21)');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000001', 'x@example.com', 'viewer')$$,
                    '42501', 'admin without MFA cannot invite');

select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');
select tests.rows($$with u as (update public.workspaces set name = 'Channeliam Intel', email_digest_enabled = false returning 1) select count(*) from u$$, 1, 'admin with MFA can change ordinary settings');
select tests.throws($$update public.workspaces set ai_daily_research_limit = 5000$$, '42501', 'admin cannot change AI daily limits (owner only, D24)');
select tests.throws($$update public.workspaces set require_human_verification_before_crm = false$$, '42501', 'admin cannot switch off human verification before CRM');
select tests.throws($$update public.workspaces set block_auto_merge_by_name = false$$, '42501', 'admin cannot switch off the no-auto-merge rule');

select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select tests.rows($$with u as (update public.workspaces set name = 'y' returning 1) select count(*) from u$$, 0, 'owner without MFA cannot change settings');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.rows($$with u as (update public.workspaces set ai_daily_research_limit = 80 returning 1) select count(*) from u$$, 1, 'owner with MFA can change AI limits');
select tests.throws($$update public.workspaces set is_demo = true$$,  '42501', 'is_demo is not client-writable');
select tests.throws($$update public.workspaces set slug = 'new-slug'$$, '42501', 'slug is not client-writable');
select tests.throws($$update public.workspaces set created_by = null$$, '42501', 'created_by is not client-writable');
select tests.throws($$insert into public.workspaces (name, slug) values ('Mine', 'mine')$$, '42501', 'clients cannot create workspaces directly');
select tests.throws($$select public.create_workspace('Mine', 'mine', '00000000-0000-0000-0000-00000000000a')$$, '42501', 'clients cannot call create_workspace (server-side only)');
select tests.throws($$delete from public.workspaces$$, '42501', 'clients cannot delete workspaces');

select tests.as_user('00000000-0000-0000-0000-00000000000f', 'aal2');
select tests.rows($$with u as (update public.workspaces set name = 'z' returning 1) select count(*) from u$$, 0, 'viewer cannot change settings');
select tests.rows($$with u as (update public.workspace_retention_policies set retention_days = 30 returning 1) select count(*) from u$$, 0, 'viewer cannot change retention');
select tests.rows($$select count(*) from public.workspace_retention_policies$$, 7, 'viewer can read retention policies');
select tests.as_user('00000000-0000-0000-0000-00000000000e', 'aal2');
select tests.rows($$with u as (update public.workspaces set name = 'z' returning 1) select count(*) from u$$, 0, 'analyst cannot change settings');

select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');
select tests.rows($$with u as (update public.workspace_retention_policies set retention_days = 365 where category = 'notifications' returning 1) select count(*) from u$$, 1, 'admin with MFA can change retention');
select tests.throws($$update public.workspace_retention_policies set retention_days = 100 where category = 'audit_log'$$, '23514', 'audit log retention stays >= 24 months for admins too');
select tests.as_postgres();
select tests.ok((select updated_by from public.workspace_retention_policies
                 where workspace_id = '10000000-0000-0000-0000-000000000001' and category = 'notifications') = '00000000-0000-0000-0000-00000000000d',
                'retention change records who made it');

-- ============================================================ 4. membership table is RPC-only
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.throws($$insert into public.workspace_members (workspace_id, user_id, role) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'admin')$$,
                    '42501', 'members cannot be inserted directly');
select tests.throws($$update public.workspace_members set role = 'owner'$$, '42501', 'roles cannot be updated directly');
select tests.throws($$delete from public.workspace_members$$, '42501', 'members cannot be deleted directly');

select tests.as_user('00000000-0000-0000-0000-00000000000f', 'aal2');
select tests.throws($$update public.workspace_members set role = 'owner' where user_id = '00000000-0000-0000-0000-00000000000f'$$,
                    '42501', 'viewer cannot promote themselves');

-- ============================================================ 5. user_profiles
select tests.as_user('00000000-0000-0000-0000-00000000000f', 'aal1');
select tests.rows($$with u as (update public.user_profiles set full_name = 'Viewer V' where id = '00000000-0000-0000-0000-00000000000f' returning 1) select count(*) from u$$, 1, 'users can edit their own name');
select tests.rows($$with u as (update public.user_profiles set full_name = 'pwned' where id = '00000000-0000-0000-0000-00000000000a' returning 1) select count(*) from u$$, 0, 'users cannot edit someone else''s profile');
select tests.throws($$update public.user_profiles set id = gen_random_uuid() where id = '00000000-0000-0000-0000-00000000000f'$$, '42501', 'profile id is not writable');
select tests.throws($$insert into public.user_profiles (id, full_name) values (gen_random_uuid(), 'fake')$$, '42501', 'profiles cannot be inserted by clients');

-- ============================================================ 6. invitations (D1, D2)
select tests.as_user('00000000-0000-0000-0000-00000000000f', 'aal2');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000001', 'x@example.com', 'viewer')$$,
                    '42501', 'viewer cannot invite');
select tests.rows($$select count(*) from public.workspace_invitations$$, 0, 'viewer cannot see invitations');

select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');
select tests.lives($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000001', 'Guest@Example.com', 'viewer')$$,
                   'admin with MFA can invite a viewer');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000001', 'boss@example.com', 'admin')$$,
                    '42501', 'admin cannot invite another admin');
select tests.throws($$insert into public.workspace_invitations (workspace_id, email, role, invited_by) values ('10000000-0000-0000-0000-000000000001', 'y@example.com', 'viewer', '00000000-0000-0000-0000-00000000000a')$$,
                    '42501', 'invited_by cannot be forged');
select tests.throws($$update public.workspace_invitations set role = 'admin'$$, '42501', 'invitation role cannot be changed after creation');
select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.lives($$insert into public.workspace_invitations (workspace_id, email, role) values ('10000000-0000-0000-0000-000000000001', 'unconfirmed@example.com', 'admin')$$,
                   'owner with MFA can invite an admin');

-- wrong person
select tests.as_user('00000000-0000-0000-0000-00000000000e', 'aal1');
select tests.rows($$select count(*) from public.my_pending_invitations()$$, 0, 'other users do not see the guest''s invitation');
select tests.as_postgres();
select null from set_config('test.guest_inv', (select id::text from public.workspace_invitations where lower(email::text) = 'guest@example.com'), true);
select tests.as_user('00000000-0000-0000-0000-00000000000e', 'aal1');
select tests.throws($$select public.accept_invitation(current_setting('test.guest_inv')::uuid)$$, '42501', 'an invitation cannot be accepted by a different account');

-- unconfirmed email
select tests.as_user('00000000-0000-0000-0000-000000000002', 'aal1');
select tests.rows($$select count(*) from public.my_pending_invitations()$$, 0, 'unconfirmed email: no pending invitations shown');
select tests.as_postgres();
select null from set_config('test.unc_inv', (select id::text from public.workspace_invitations where lower(email::text) = 'unconfirmed@example.com'), true);
select tests.as_user('00000000-0000-0000-0000-000000000002', 'aal1');
select tests.throws($$select public.accept_invitation(current_setting('test.unc_inv')::uuid)$$, '42501', 'an unconfirmed email cannot accept an invitation');

-- the invited guest
select tests.as_user('00000000-0000-0000-0000-000000000001', 'aal1');
select tests.rows($$select count(*) from public.my_pending_invitations()$$, 1, 'guest sees their pending invitation (email matched case-insensitively)');
select tests.lives($$select public.accept_invitation(current_setting('test.guest_inv')::uuid)$$, 'guest accepts the invitation');
select tests.rows($$select count(*) from public.my_workspaces() where role = 'viewer'$$, 1, 'guest is now a viewer of workspace 1');
select tests.rows($$select count(*) from public.workspaces$$, 1, 'guest now sees workspace 1 (and only it)');
select tests.throws($$select public.accept_invitation(current_setting('test.guest_inv')::uuid)$$, '42501', 'an invitation cannot be accepted twice');
select tests.throws($$select public.accept_invitation(gen_random_uuid())$$, '42501', 'unknown invitation ids give the same generic error');

-- expired and revoked
select tests.as_postgres();
insert into public.workspace_invitations (workspace_id, email, role, invited_by, expires_at)
values ('10000000-0000-0000-0000-000000000001', 'owner.b@example.com', 'analyst', '00000000-0000-0000-0000-00000000000a', now() - interval '1 minute');
select null from set_config('test.expired_inv', (select id::text from public.workspace_invitations where lower(email::text) = 'owner.b@example.com'), true);
select tests.as_user('00000000-0000-0000-0000-00000000000b', 'aal2');
select tests.throws($$select public.accept_invitation(current_setting('test.expired_inv')::uuid)$$, '42501', 'an expired invitation cannot be accepted');

select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.rows($$with u as (update public.workspace_invitations set revoked_at = now() where email = 'unconfirmed@example.com' returning 1) select count(*) from u$$, 1, 'owner can revoke an invitation');
select tests.as_postgres();
update auth.users set email_confirmed_at = now() where email = 'unconfirmed@example.com';
select tests.as_user('00000000-0000-0000-0000-000000000002', 'aal1');
select tests.throws($$select public.accept_invitation(current_setting('test.unc_inv')::uuid)$$, '42501', 'a revoked invitation cannot be accepted');

-- ============================================================ 7. membership rules (D2)
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal1');
select tests.throws($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'reviewer')$$, '42501', 'admin without MFA cannot change roles');
select tests.as_user('00000000-0000-0000-0000-00000000000d', 'aal2');
select tests.lives($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'reviewer')$$, 'admin can make an analyst a reviewer');
select tests.throws($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000f', 'admin')$$, '42501', 'admin cannot grant admin');
select tests.throws($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'viewer')$$, '42501', 'admin cannot demote an owner');
select tests.throws($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'owner')$$, '42501', 'admin cannot promote themselves');
select tests.throws($$select public.remove_member('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a')$$, '42501', 'admin cannot remove an owner');
select tests.rows($$select count(*) from public.list_workspace_members('10000000-0000-0000-0000-000000000001') where email is not null$$, 5, 'admins see member emails');
select tests.lives($$select public.remove_member('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001')$$, 'admin can remove a viewer');

select tests.as_user('00000000-0000-0000-0000-00000000000f', 'aal2');
select tests.rows($$select count(*) from public.list_workspace_members('10000000-0000-0000-0000-000000000001')$$, 4, 'viewer can see the team list');
select tests.rows($$select count(*) from public.list_workspace_members('10000000-0000-0000-0000-000000000001') where email is not null$$, 0, 'viewers do not see member emails');
select tests.throws($$select public.remove_member('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e')$$, '42501', 'viewer cannot remove members');

select tests.as_user('00000000-0000-0000-0000-00000000000a', 'aal2');
select tests.throws($$select public.leave_workspace('10000000-0000-0000-0000-000000000001')$$, '23514', 'the last owner cannot leave');
select tests.throws($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'admin')$$, '23514', 'the last owner cannot demote themselves');
select tests.lives($$select public.set_member_role('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'owner')$$, 'owner can promote an admin to owner');
select tests.lives($$select public.leave_workspace('10000000-0000-0000-0000-000000000001')$$, 'an owner can leave once another owner exists');
select tests.rows($$select count(*) from public.workspaces$$, 0, 'after leaving, the workspace is no longer visible');

select tests.as_user('00000000-0000-0000-0000-00000000000e', 'aal1');
select tests.lives($$select public.leave_workspace('10000000-0000-0000-0000-000000000001')$$, 'a reviewer can leave');

-- ============================================================ 8. structural guarantees
select tests.as_postgres();
select tests.rows($$select count(*) from pg_tables t where t.schemaname = 'public'
                    and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename)$$,
                  0, 'every public table has at least one RLS policy');
select tests.rows($$select count(*) from pg_policies where schemaname = 'public' and (roles && array['public','anon']::name[])$$,
                  0, 'no policy applies to anon or PUBLIC');
select tests.rows($$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname in ('public','private','audit') and p.prosecdef
                      and not coalesce(p.proconfig @> array['search_path=""'], false)$$,
                  0, 'every SECURITY DEFINER function pins an empty search_path');
select tests.rows($$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname in ('public','private') and has_function_privilege('anon', p.oid, 'EXECUTE')$$,
                  0, 'anon can execute no function in public or private');
select tests.rows($$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname = 'create_workspace'
                      and has_function_privilege('authenticated', p.oid, 'EXECUTE')$$,
                  0, 'create_workspace is not executable by clients');

select * from tests.finish();
