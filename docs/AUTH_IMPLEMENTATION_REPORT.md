# Authentication — Implementation Report

_Date: 2026-12-19 · Scope: frontend authentication on top of migrations 0001–0004 · Status: built and tested locally; **auth is off by default**, so the app behaves exactly as before until you switch it on._

## 1. Summary

The app now has a complete authentication layer:

- **Sign-in methods:** Supabase Auth with email + password, Google sign-in and magic links.
- **Email links:** email confirmation, invitation acceptance and password recovery.
- **Two-step verification:** TOTP, enrolled and verified in the app.
- **Session handling:** sessions persist across reloads, and every protected route has a guard.
- **Workspaces and roles:** memberships load from the database, and a workspace switcher sets the active role. The five-role permission model is applied to page actions.
- **Logout.**

It is controlled by one switch, `VITE_AUTH_MODE`:

| Mode | What happens | Where it applies |
|---|---|---|
| `off` (default) | No login. Demo identity (Meera Nair) acting as owner, so every action is allowed. Identical to the previous app. | Everywhere; it is the current setting |
| `supabase` | Real Supabase Auth against the configured project | When you choose to enable it |
| `mock` | In-browser fake auth backend with test personas and a mock inbox. No network calls, no email. | Development server only. Production builds ignore it and the code is not in `dist/` |

Data still comes from the demo repository (`VITE_DATA_SOURCE=demo`). Supabase data mode was **not** enabled.

## 2. What did not change (your constraints)

| Constraint | Result |
|---|---|
| Preserve all 13 routes | All 13 routes are unchanged and load in both modes (tested). `/` and `*` still go to `/dashboard`. |
| Preserve UI design | Auth pages reuse the app's brand lockup, slate/white cards and blue primary buttons. AppShell is unchanged in demo mode. In auth mode it shows the real name and role, a workspace list and Sign out. |
| Keep demo mode | Default mode. Tested: no login, demo identity, all actions available, no console errors. |
| No production Supabase config change | None. `config push` was not run. |
| No real invitations | None sent. No invitation-sending code exists yet (see §7). |
| No production test users | None created. Real-backend checks used only calls that cannot create users (§5.3). |
| No new production migrations | None written or applied. |
| Supabase data mode off | `VITE_DATA_SOURCE` stays `demo`. |

## 3. Files

### Created
| File | Purpose |
|---|---|
| `src/lib/runtimeConfig.ts` | `dataSource` and `authMode` flags. Has no imports, so demo mode never downloads supabase-js. |
| `src/auth/permissions.ts` | Role type and labels, the capability matrix (SECURITY_PLAN §3), `roleCan()`, and the MFA-required roles |
| `src/auth/backend.ts` | `AuthBackend` interface, user-facing error messages, password rule (12+ chars, upper, lower, digit, same as `config.jsonc`), and `safeNextPath()` (open-redirect guard) |
| `src/auth/supabaseBackend.ts` | Real implementation on supabase-js with the publishable key only. Handles `token_hash`, PKCE `code` and implicit-token redirects. Calls `my_workspaces`, `my_pending_invitations`, `accept_invitation` and `list_workspace_members`. |
| `src/auth/mockBackend.ts` | **Development only.** Fake personas, mock inbox, and the same rules the UI relies on |
| `src/auth/AuthProvider.tsx` | Session, profile, memberships, active workspace (validated against memberships), role, MFA level, recovery state, sign-out |
| `src/auth/usePermissions.ts` | `can(cap)` and `guard(cap)`; `guard` shows an explanatory toast when the role isn't allowed |
| `src/auth/RequireAuth.tsx` | Route guard, plus `AuthPagesOnly` (auth pages redirect to the app when auth is off) |
| `src/pages/auth/AuthLayout.tsx` | Shared auth page frame, fields, buttons, notices and loader; mock inbox panel (mock mode only) |
| `src/pages/auth/Login.tsx` | Google, email + password, magic link, link to forgot password |
| `src/pages/auth/AuthCallback.tsx` | Completes every email or OAuth redirect and strips tokens from the address bar |
| `src/pages/auth/PasswordPages.tsx` | Forgot password, reset/set password, verify-email page |
| `src/pages/auth/Mfa.tsx` | TOTP enrolment (QR code and manual key) and verification |
| `src/pages/auth/AcceptInvite.tsx` | Lists invitations for the signed-in, confirmed email and accepts them through `accept_invitation` |
| `.env.authmock` | `VITE_AUTH_MODE=mock`, used by `vite --mode authmock`. No secrets. |
| `docs/AUTH_IMPLEMENTATION_REPORT.md` | This report |

### Modified
| File | Change |
|---|---|
| `src/App.tsx` | Wrapped in `AuthProvider`. The 13 routes are wrapped by `RequireAuth`. Added 7 public routes: `/login`, `/auth/callback`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email`, `/auth/mfa`, `/accept-invite` (all lazy-loaded). |
| `src/components/layout/AppShell.tsx` | Identity comes from auth in auth mode. Workspace switcher with roles. Sign out. Reset Demo is disabled for non-owner/admin roles. Demo mode looks the same as before. |
| `src/pages/Leads.tsx` | Guards on CRM approval/link, inline verify and notes. Status and assignee selects are disabled without `manageLeads`. |
| `src/pages/ProfileDetail.tsx` | Guards on edit, verify, mark not relevant, add to leads, research note, run research, link/unlink identity and approve evidence |
| `src/pages/VerificationQueue.tsx` | Guards on verification actions and profile edit |
| `src/pages/CompanyDetail.tsx` | Guard on adding research |
| `src/pages/ResearchQueue.tsx` | Guard on run/retry |
| `src/pages/Sources.tsx` | Guards on add/edit and enable/disable |
| `src/pages/Settings.tsx` | Guards on save settings and reset demo |
| `src/components/comments/CommentDetailDrawer.tsx` | Guards on relevance, add to leads and manual identity link |
| `src/lib/supabase.ts` | Client config: `detectSessionInUrl: false`, because `/auth/callback` completes redirects explicitly. Re-exports the flags from `runtimeConfig`. |
| `src/env.d.ts` | Added `VITE_AUTH_MODE` |
| `.env.example` | Documented `VITE_AUTH_MODE` |
| `.claude/launch.json` | Added `dev-auth-mock` (port 3001) |
| `docs/AUTH_IMPLEMENTATION_PLAN.md` | Status line. Env name corrected to `VITE_SUPABASE_PUBLISHABLE_KEY`. |

`.env.local` was not read or changed.

## 4. How the flows work

**Route guard order:** no session → `/login?next=…` · recovery in progress → `/auth/reset-password` · email not confirmed → `/auth/verify-email` · authenticator present but not used this session (aal1 → aal2 possible) → `/auth/mfa` · no membership → `/accept-invite` · owner/admin in any workspace without an authenticator → `/auth/mfa` (enrol, required by D21) · otherwise the app.

| Flow | Behaviour |
|---|---|
| Password sign-in | `signInWithPassword`. Wrong credentials and unconfirmed emails get clear messages. |
| Google | `signInWithOAuth('google')` → `/auth/callback?code=…` → PKCE exchange |
| Magic link | `signInWithOtp({ shouldCreateUser: false })`. Unknown emails are refused, since sign-up is disabled and access is by invitation only. |
| Invitation | The email link (implicit tokens, `token_hash` or `code`) → callback → `/accept-invite` → `accept_invitation(id)`. The database re-checks email, expiry and revocation. |
| Email confirmation | Callback with `type=signup` → app. Resend button on `/auth/verify-email`. |
| Password recovery | `/auth/forgot-password` gives the same answer whether or not the account exists → email link → callback (`type=recovery`) → `/auth/reset-password`. The app is unreachable until a new password is set. |
| MFA | Enrol: `mfa.enroll(totp)` (removes abandoned unverified factors first) → QR code and manual key → `challengeAndVerify`. Verify: `challengeAndVerify` on the verified factor. |
| Session persistence | supabase-js localStorage session with auto refresh. The provider re-hydrates on every auth event. |
| Workspace loading | `my_workspaces()`. The active workspace id is stored in localStorage but only used if it is still one of your memberships. |
| Logout | `signOut({ scope: 'local' })`, clears the stored workspace, then `/login`. |
| Redirect safety | `next` accepts only same-origin paths (`/x`, not `//host` or `/\`). Tokens are removed from the URL before processing. |

**Role permissions in the UI** follow SECURITY_PLAN §3 exactly. Disallowed actions are blocked with a toast such as "Viewer accounts cannot verify profiles and evidence…", and lead status/assignee selects are disabled. The database enforces the same rules independently; the UI checks only give early feedback.

## 5. Test results

### 5.1 Build and static checks
| Check | Result |
|---|---|
| `tsc --noEmit` | Pass, 0 errors |
| `bun run build` | Pass |
| Mock code in `dist/` (`Mock-Password`, `owner@mock.test`, `mock-google-code`) | Absent |
| `sb_secret` / `service_role` in `src/` | None. The only `sb_secret_` string in `dist/` is supabase-js's own key-prefix check. |
| supabase-js in demo mode | Not loaded: it ships only in the lazy `supabaseBackend` chunk (58 kB gzipped) |
| Role matrix: 16 capabilities × 5 roles, plus null role | **80/80 match** SECURITY_PLAN §3; a null role gets nothing |

### 5.2 Browser tests (local dev server)
**Demo mode (`VITE_AUTH_MODE=off`)**
| Test | Result |
|---|---|
| All 13 routes render with correct titles, including `/profiles/prof-02` and `/companies/comp-01` | Pass |
| `/login`, `/auth/mfa`, `/accept-invite` redirect to `/dashboard` | Pass |
| User menu shows Meera Nair, no Sign out (unchanged) | Pass |
| Console errors | None |

**Mock auth mode (`vite --mode authmock`)**
| # | Test | Result |
|---|---|---|
| 1 | Unauthenticated `/` → `/login?next=/` | Pass |
| 2 | Wrong password → "The email or password is incorrect." | Pass |
| 3 | Viewer signs in → dashboard, avatar shows "VV", workspace "Channeliam (mock)" | Pass |
| 4 | Viewer: 40/40 lead selects disabled; Approve is refused with the role toast; Settings save is refused; Reset Demo disabled ("Owners and admins only") | Pass |
| 5 | Reload on `/leads` keeps the session | Pass |
| 6 | Sign out → `/login`; visiting `/leads` afterwards → `/login?next=/leads` | Pass |
| 7 | Analyst returns to the requested `/leads`; 0/20 selects disabled. Switching to "MENA Desk" (viewer there) → 20/20 disabled; choice stored | Pass |
| 8 | Owner (has authenticator) → `/auth/mfa`; `/settings` blocked before the code; wrong code refused; correct code → `/settings` | Pass |
| 9 | Admin (no authenticator) → required enrolment with QR code and key; after enrolling, the next sign-in asks for verification, not enrolment | Pass |
| 10 | Invitee with no membership is held on `/accept-invite`, which lists the invitation (Analyst, expiry date); `/dashboard` redirects back | Pass |
| 11 | Invitation email link while signed out → signed in, token removed from the URL → Accept → dashboard as Analyst | Pass |
| 12 | Reusing the spent invitation link → "This link has expired. Request a new one." | Pass |
| 13 | Unconfirmed account → "Please confirm your email address first…" | Pass |
| 14 | Forgot password for an unknown email → same neutral message, no email produced | Pass |
| 15 | Recovery link → `/auth/reset-password`; trying `/leads` stays on reset; short, no-digit and mismatched passwords refused; save → dashboard | Pass |
| 16 | Old password then refused; new password works | Pass |
| 17 | Magic link: unknown email refused; known email → link → signed in | Pass |
| 18 | Google (simulated redirect with `code`) → signed in as the Google persona | Pass |
| 19 | Open redirect: `/login?next=//evil.example/steal` → after sign-in lands on `/dashboard` | Pass |
| 20 | Console errors across all of the above | None |

### 5.3 Real Supabase adapter against your project (non-mutating calls only)
| Call | Result |
|---|---|
| `getSession()` | `null` |
| Password sign-in, non-existent account | "The email or password is incorrect." (no user created) |
| Magic link, unknown email, `shouldCreateUser: false` | Refused: "There is no account for this email. Access is by invitation only." Sign-up is disabled, so no user and no email. |
| Callback with a bogus `token_hash` | "This link has expired. Request a new one." |
| Callback with no parameters | "This sign-in link is incomplete or has already been used." |
| `my_workspaces()` as anonymous | `permission denied for function my_workspaces` (expected) |
| Google authorize endpoint | HTTP 400 "provider is not enabled", so Google is **not configured yet** in production (see §7) |
| Assurance level with no session | aal1/aal1 |

**Not re-checked:** a final read-only count of `auth.users` was refused by the API (HTTP 403, "account does not have the necessary privileges"). The Supabase CLI login has lost the access it had earlier in this session. The calls above cannot create users, and the earlier count was 0.

## 6. Running it locally
```powershell
npx vite --mode authmock --port=3001
```
Open http://localhost:3001. Mock personas (fake, browser-local; password `Mock-Password-2026`, authenticator code `123456`):

| Email | Role / situation |
|---|---|
| `owner@mock.test` | Owner, has an authenticator (verify step) |
| `admin@mock.test` | Admin, no authenticator (must enrol) |
| `analyst@mock.test` | Analyst in Channeliam, Viewer in MENA Desk |
| `reviewer@mock.test` | Reviewer |
| `viewer@mock.test` | Viewer |
| `invitee@mock.test` | No workspace, one pending invitation (link in the mock inbox) |
| `unconfirmed@mock.test` | Email not confirmed |
| `google.user@mock.test` | Signed in by "Continue with Google" |

To reset the mock, clear the `channeliam_mock_auth_v1` key in localStorage.

## 7. Before switching production to `VITE_AUTH_MODE=supabase` (each needs your approval)

1. **Google sign-in:** create the Google OAuth client and enable the provider in Supabase. This is a production configuration change.
2. **Email:** custom SMTP on the Channeliam domain (D19). Email templates should link to `/auth/callback?token_hash={{ .TokenHash }}&type=…` so links also work when opened in a different browser. The default PKCE links only work in the browser that requested them.
3. **Site URL and redirect URLs:** replace the temporary `http://localhost:3000` with the real app address once it exists.
4. **Inviting people and creating the first workspace:** these need the secret key, so they must run in an Edge Function (`create_workspace` is service-role-only; invitations use `inviteUserByEmail` plus a `workspace_invitations` row). Not built, as you asked: no real invitations.
5. **First owner:** an invited owner enrols an authenticator on first sign-in (enforced).

## 8. Known limitations
- **Roles don't touch real data yet.** Data is still the demo repository, so role checks are front-end only. The database rules are already in place for when data mode is switched on.
- **D2 "analysts cannot verify their own evidence"** is enforced by the database verification functions (future migration). Demo evidence has no creator, so the UI allows analysts to verify, as the matrix states.
- **Team names still come from the demo.** Settings' team roster and the Leads assignee list use demo names. `listWorkspaceMembers()` is ready in the adapter for when data mode is enabled.
- **No authenticator management screen.** There is no "remove/replace authenticator" screen in Settings yet; the adapter has `unenrollFactor`. Recovery for a lost authenticator is an admin task.
- **Port 3000 was busy** on this machine during testing, so the demo server ran on 3001.
