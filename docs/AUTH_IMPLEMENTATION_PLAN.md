# Channeliam Audience Intelligence — Authentication Implementation Plan

_Status: **implemented in the frontend (2026-12-19), tested locally; auth stays off by default.** See [AUTH_IMPLEMENTATION_REPORT.md](AUTH_IMPLEMENTATION_REPORT.md) for what was built, how it was tested and what remains. Migrations 0001–0004 are applied to production. The demo implementation remains the default; nothing is deployed._

Decisions applied: D1 (invite-only; Google Workspace SSO + magic link), D2 (roles), D3 (multi-workspace capable, one launch workspace), D19 (custom email domain, pending), D20 (no demo data in production), D21 (MFA for owners/admins), D22 (TanStack Query).

## 1. Principles

1. **Only the public anon (publishable) key and project URL reach the browser.** The service-role key, Google OAuth client secret, SMTP password and every API key live in Supabase project settings or Edge Function secrets, never in `src/`, `.env` files that ship to the client, or the repository.
2. **The database is the authority.** The UI hides what a role cannot do, but RLS, column grants and the `SECURITY DEFINER` functions from 0004 enforce it, so a modified client gains nothing.
3. **Membership is live.** Roles are read from `workspace_members` on every request, not from JWT claims, so removing a member or changing a role takes effect immediately.
4. **Demo first, switch later.** A build-time flag keeps the current demo behaviour until the Supabase path has passed staging tests.

## 2. What already exists (migrations 0001–0004)

| Capability | Database object | Tested |
|---|---|---|
| Profile row for every auth user | trigger `on_auth_user_created` → `user_profiles` | ✅ |
| Workspaces, members, roles | `workspaces`, `workspace_members`, `workspace_role` | ✅ |
| Invite-only access | `workspace_invitations`, `my_pending_invitations()`, `accept_invitation()` | ✅ (wrong account, unconfirmed email, expired, revoked, reuse) |
| MFA for owner/admin rights | `private.is_admin/is_owner` require `aal2` | ✅ |
| Team list, workspace switcher | `list_workspace_members()`, `my_workspaces()` | ✅ |
| Role management | `set_member_role()`, `remove_member()`, `leave_workspace()` | ✅ (admin limits, last owner) |
| First workspace | `create_workspace()` (service role only) | ✅ |
| Isolation | RLS on all tables, no `anon` grants | ✅ (96 security tests) |

## 3. Supabase Auth configuration

Local values are already in `supabase/config.jsonc`. Staging and production are set in the dashboard (or `supabase config push` once linked, only with your approval).

| Setting | Value | Why |
|---|---|---|
| Allow new sign-ups | **Off** | D1. Users are created only by invitation (admin API) |
| Email provider | On, used for magic links / OTP | Fallback for invited external reviewers |
| Confirm email | On (staging/production) | `accept_invitation` requires a confirmed email |
| Google provider | On, client ID/secret from Channeliam's Google Cloud project; consent screen **Internal** (Workspace users only) | D1 SSO. The client secret goes into the Supabase dashboard only |
| Anonymous sign-ins | Off | |
| Password sign-in | Not offered in the UI; minimum 12 characters with letters and digits if ever used, plus leaked-password protection | |
| MFA | TOTP enroll + verify on | D21. Confirm in staging that TOTP is available on the Free plan; Pro is being evaluated for production anyway (D18) |
| JWT expiry | 3600 s, refresh-token rotation on | |
| Site URL / redirect allow-list | Exact origins only: `http://127.0.0.1:3000` (local), staging URL, production URL; paths `/auth/callback` and `/accept-invite` | No wildcards |
| SMTP | Custom sender on the Channeliam domain with SPF/DKIM/DMARC | D19, **blocked until the domain is configured**. Supabase's built-in mailer is rate-limited and for testing only |
| Email templates | Invite and magic-link templates branded "Channeliam Audience Intelligence", linking to `/auth/callback` | |

## 4. Flows

### 4.1 Bootstrap (once per environment)
1. You sign in to the Supabase dashboard and invite the first owner (yourself) from **Authentication → Users → Invite**.
2. A server-side script or the SQL editor runs `select public.create_workspace('Channeliam', 'channeliam', '<owner user id>')`. This function is not callable from the browser.
3. The owner signs in, enrolls TOTP (§4.4), and invites the team from Settings.

### 4.2 Inviting a member
```mermaid
sequenceDiagram
  participant A as Admin (aal2)
  participant UI as Settings › Team
  participant DB as Postgres (RLS)
  participant EF as Edge Function invite-member
  participant Auth as Supabase Auth
  participant G as Invitee
  A->>UI: email + role
  UI->>DB: insert workspace_invitations (RLS: admin+MFA, admins can't invite admins)
  UI->>EF: invoke(invitation_id) with the admin's JWT
  EF->>DB: re-read invitation as the caller (RLS proves the caller may see it)
  EF->>Auth: admin.inviteUserByEmail(email, redirectTo=/accept-invite)  [service role, server-side]
  Auth-->>G: invite email (custom SMTP)
  G->>Auth: opens link → session (email confirmed)
  G->>DB: my_pending_invitations() → accept_invitation(id)
  DB-->>G: membership created with the invited role
```
If the invitee already has an account (for example, a member of another workspace), the Edge Function sends a magic link instead of an invite. Acceptance is the same.

### 4.3 Signing in
- **Staff:** "Continue with Google" (`signInWithOAuth({ provider: 'google', options: { redirectTo: '<origin>/auth/callback', queryParams: { hd: '<channeliam domain>' } } })`). Because sign-ups are off, a Google account that was never invited cannot create a user. The `hd` hint is a convenience only; the real gate is invitation plus membership.
- **Invited external reviewers:** email magic link (`signInWithOtp({ email, options: { shouldCreateUser: false } })`).
- **To verify in staging:** an invited user who later signs in with Google using the same address is linked to the same user (automatic identity linking for verified emails), not refused.

### 4.4 MFA (D21)
After sign-in, `AuthProvider` reads `my_workspaces()` and `mfa.getAuthenticatorAssuranceLevel()`:
- The user is owner/admin in any workspace and has no factor: show **Set up authenticator** (`mfa.enroll({ factorType: 'totp' })`, QR code, verify).
- They have a factor but the session is `aal1`: show **Enter code** (`mfa.challenge` + `mfa.verify`).
- Everyone else is offered MFA as optional (recommended for reviewers).

The database already treats an owner/admin `aal1` session as an ordinary member, so skipping this screen only removes their admin rights.

### 4.5 Workspace selection
`my_workspaces()` → if one, select it; if several, a switcher in the existing workspace menu in `AppShell`. Only the **ID** of the active workspace is kept in `localStorage`; it is re-validated against `my_workspaces()` on every load. Every query key includes the workspace ID, and the TanStack Query cache is cleared on sign-out and on workspace switch.

### 4.6 Sign-out and removal
**Sign out** in the existing user menu calls `auth.signOut()` (revokes the refresh token) and clears the query cache. A member removed by an admin loses access on their next request (RLS), and the UI handles the `42501` / empty result by returning to the workspace picker.

## 5. Frontend changes (no redesign)

| File | Change |
|---|---|
| `src/lib/supabase.ts` _(new)_ | `createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce' } })`; redirects are completed by `/auth/callback`. Created only when `VITE_AUTH_MODE=supabase` (as implemented; see AUTH_IMPLEMENTATION_REPORT.md) |
| `src/lib/database.types.ts` _(generated)_ | `supabase gen types typescript --local`; enum unions match `src/types` (checked by `check-enum-parity.mjs`) |
| `src/auth/AuthProvider.tsx` _(new)_ | session, `user_profiles` row, `my_workspaces()`, active workspace, MFA state; exposes `useAuth()` |
| `src/auth/RequireAuth.tsx` _(new)_ | Route guard wrapping the existing `AppShell` route; sends to `/login`, `/auth/verify-email`, `/auth/mfa` or `/accept-invite` |
| `src/pages/Login.tsx`, `AuthCallback.tsx`, `AcceptInvite.tsx`, `Mfa.tsx` _(new)_ | Built from existing UI components (`EmptyState`, buttons, cards) to match the current look |
| `src/App.tsx` | Add the four public routes; wrap the shell in `RequireAuth` **only in Supabase mode** |
| `src/components/layout/AppShell.tsx` | User menu shows the real name/role; adds **Sign out**; workspace menu becomes the switcher. Demo mode is unchanged |
| `src/pages/Settings.tsx` | Team section reads `list_workspace_members()`; Invite / change role / remove for admins. Demo mode keeps `TEAM_MEMBERS` |
| `src/pages/Leads.tsx` | Assignee list from `list_workspace_members()` in Supabase mode |
| `.env.example` _(new)_ | `VITE_DATA_SOURCE=demo`, `VITE_AUTH_MODE=off`, `VITE_SUPABASE_URL=`, `VITE_SUPABASE_PUBLISHABLE_KEY=`. `.env*` is already gitignored |
| `index.html` / hosting | Content-Security-Policy `connect-src` limited to the Supabase project URL |
| `package.json` | Add `@supabase/supabase-js`, `@tanstack/react-query` |

`VITE_DATA_SOURCE=demo` (default) keeps every page on `demoRepository` with no login, exactly as today. The demo implementation is removed only after you sign off on staging.

## 6. Edge Function needed for auth

**`invite-member`**: verifies the caller's JWT, re-reads the invitation **as the caller** (so RLS proves they are an owner/admin with MFA), then uses the service role to call `auth.admin.inviteUserByEmail` (or send a magic link to an existing user), rate-limited per workspace. Secrets: `SUPABASE_SERVICE_ROLE_KEY` is provided to functions automatically and never leaves the server.

## 7. Test plan

| Stage | What | Status |
|---|---|---|
| Database | 141 SQL tests for 0001–0004 + enum parity | ✅ passed 2026-12-19 on PostgreSQL 17 with the Supabase stand-in |
| Local stack | Re-run the same tests on `supabase start` (real GoTrue, PostgREST) once Docker has enough memory; generate DB types | ⏳ blocked by memory on this machine |
| API (local) | Script with two test users in two workspaces: REST reads across tenants return nothing; `anon` key gets `401`/empty; invite → accept → member; admin `aal1` vs `aal2` | ⏳ after the local stack |
| Frontend (local) | Login, callback, accept invite, MFA enroll/verify, workspace switch, sign out; demo mode unchanged (`bun run build`, route smoke test) | ⏳ after implementation |
| Staging | Same flows with Google SSO and the Channeliam SMTP sender; isolation checked with two real accounts | ⏳ needs the staging project and D19 domain |
| Production | Only after your approval | — |

## 8. What I need from you before the next steps

1. **Create the staging Supabase project** (Mumbai, Free plan) in Channeliam's Supabase organization, or approve me linking a project you create. I will not create or link hosted projects myself.
2. **Google Cloud OAuth client** (Internal consent screen) for the staging and production redirect URLs, entered directly in the Supabase dashboard.
3. **Email domain** for D19 (SPF/DKIM/DMARC) and an SMTP provider account.
4. **Approval to apply migrations 0001–0004 to staging** (`supabase db push`). Production stays untouched until you approve it separately.
