# Production Activation Plan: switching the live app to Supabase

_Date: 2026-12-21. Status: **in progress.** B1 is done (PRs #1 and #2 merged); B2 is settled (addresses below); B4 is done in code (Google button hidden). Phase 1 redirect settings were **pushed on 2026-12-21** (see below). **No Vercel variables are set.**_

Related documents: [FRONTEND_SUPABASE_INTEGRATION_REPORT.md](FRONTEND_SUPABASE_INTEGRATION_REPORT.md) (what was built and tested) · [AUTH_IMPLEMENTATION_REPORT.md §7](AUTH_IMPLEMENTATION_REPORT.md) · [SECURITY_PLAN.md](SECURITY_PLAN.md)

---

## 1. What changes and what doesn't

| | Today | After activation |
|---|---|---|
| Live app (Vercel) | Demo data, no sign-in | Real sign-in (invite-only, MFA for owners and admins), real data from the `Channeliam-Intelligence` project |
| Production database | Migrations 0001–0013, no workspaces, no users | **Same schema.** One real workspace and one real owner are added. |
| Demo | The live app | Still in the code. It runs whenever the two switches are off, for example in a separate demo deployment (§7). |

- **No new migrations are needed.**
- **No secret key goes to the browser.** Vercel gets only the project URL and the publishable key, which are public by design and protected by RLS.

**The switch is two build-time variables.** Vite bakes them into the build, so each change needs a redeploy:

```
VITE_AUTH_MODE=supabase
VITE_DATA_SOURCE=supabase
VITE_SUPABASE_URL=https://aksyfxqvhioespcankxu.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…   (Supabase → Settings → API keys)
```

**Rollback:** set the first two back to `off` and `demo`, then redeploy. The app returns to demo mode within minutes. Data already in the database stays there, untouched.

## 2. Blockers: decide these first

| # | Blocker | Why it matters | Who |
|---|---|---|---|
| B1 | **How the new code reaches Vercel.** | This folder is not a git repository. Vercel builds from wherever it is connected (probably a GitHub repository), so the integration code must be committed there before any deployment can use it. | You choose: (a) give me the repository and I commit on a branch for your review, or (b) you upload the code yourself. |
| B2 ✅ | **The app's real address**: production `https://channel-intelligence-ten.vercel.app`, preview `https://channel-intelligence-git-supabase-d0d694-channeliamwebsite-1404.vercel.app` (the `supabase-integration` branch). (Vercel production domain, plus the preview address used for testing). | Supabase sign-in links only redirect to allow-listed addresses. Today the Site URL is still the temporary `http://localhost:3000`. | You tell me the address. |
| B3 | **Email sending (custom SMTP, decision D19).** | Invitation, magic-link and password-reset emails depend on it. Supabase's built-in sender is meant for testing: it has a very low hourly limit and only delivers to your Supabase organisation's own members. Without custom SMTP, you can sign yourself in, but teammates won't get their emails. | You create the SMTP account and DNS records (SPF/DKIM/DMARC) on the Channeliam domain. You enter the SMTP password in the Supabase dashboard yourself; never paste it in chat. |
| B4 ✅ | **The "Continue with Google" button**: hidden in code (`GOOGLE_SIGN_IN_ENABLED = false` in `src/pages/auth/Login.tsx`). | Google sign-in is out of scope and not enabled. The button currently shows "Google sign-in is not configured…" when clicked. | Choose one: (a) I hide the button unless Google is enabled (a small code change, my recommendation), or (b) enable Google OAuth later. |

## 3. Phase 1: Supabase Auth settings (production configuration change)

Done by me with the Supabase CLI (`supabase config push`), the same way as before, after you approve the exact diff.

| Setting | Value |
|---|---|
| Site URL | The production address from B2 |
| Redirect URLs | Production address + `/auth/callback`, and the exact preview address. No wildcards (SECURITY_PLAN). |
| Sign-ups | Stay **disabled** (invite-only, D1) |
| Email templates | Links use `/auth/callback?token_hash={{ .TokenHash }}&type=…`, so they work in any browser |
| SMTP | Enabled once B3 is ready. You enter the password in the dashboard. |
| MFA (TOTP) | Already enabled; no change |

**Before pushing**, I show you the `supabase config push` diff and wait for your OK.

**Drafted values (in `supabase/config.jsonc`, not pushed):**

- `site_url`: `https://channel-intelligence-ten.vercel.app`
- `additional_redirect_urls`: for each of the production address, the preview branch address, `http://localhost:3000` and `http://127.0.0.1:3000`, two entries:
  - `<origin>/auth/callback`
  - `<origin>/auth/callback?next=**`
- Nothing else in the file changed. Email templates and SMTP are still to do (B3).

**Applied 2026-12-21** with `supabase config push`, after a read-only `supabase config diff`. Exactly three Auth settings changed:

| Setting | Was (live) | Now |
|---|---|---|
| `additional_redirect_urls` | `http://localhost:3000`, `http://127.0.0.1:3000`, `https://channel-intelligence-ten.vercel.app/**`, preview `/**` | the 8 exact `/auth/callback` entries above |
| `enable_signup` | `true` (switched on outside this repo) | `false` (invite-only, D1) |
| `oauth_server.enabled` | `true` (switched on outside this repo) | `false` (not used) |

`site_url` was already the production address. The pooler values in the file were set to the live ones (pool size 15, max client connections 200), so they were not changed. A diff after the push shows 0 differences.

## 4. Phase 2: a preview deployment first

**Preview-only variables.** In Vercel → channel-intelligence → Settings → Environment Variables, tick **Preview** only and limit them to the branch `supabase-integration`:

| Name | Value |
|---|---|
| `VITE_AUTH_MODE` | `supabase` |
| `VITE_DATA_SOURCE` | `supabase` |
| `VITE_SUPABASE_URL` | `https://aksyfxqvhioespcankxu.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | the `sb_publishable_…` key from Supabase → Settings → API keys (never the `sb_secret_…` key) |


1. The code reaches the repository (B1), on a branch.
2. In Vercel → Project → Settings → Environment Variables, **you** add the four variables from §1 with scope **Preview only**. Production stays on demo.
3. Vercel builds a preview for that branch. Send me the preview address and I add it to Supabase's redirect list (part of Phase 1).

## 5. Phase 3: create the real workspace and owner (you, in the Supabase dashboard)

Creating a workspace needs service-role rights, and so does creating the first user. No Edge Function exists for either yet. The simplest safe route is the dashboard, run by you, once:

1. **Authentication → Users → Invite user**: enter **your own** work email. This creates your account and sends the invitation email. Use **Add user** instead if SMTP isn't ready; it creates the account with a password you choose.
2. Copy your new user's **UID** from the users list.
3. **SQL Editor**: run the following, with your real name, slug and UID.

   ```sql
   select public.create_workspace('Channeliam', 'channeliam', '<your-user-uid>');
   ```

   This creates one workspace with you as its owner. It also creates the six "Not Configured" integration rows and the default data-retention policies.
4. Open the **preview** address and sign in. You'll be asked to set up an authenticator app; owners must have one.

This is the only data added to production: your real user and the real workspace. No test users and no sample data.

## 6. Phase 4: check the preview, then switch production

**Checks on the preview, signed in as you:**

- [ ] Signing in requires the authenticator code.
- [ ] All 13 pages open and show their empty states, with no errors.
- [ ] Settings → Team lists you as Owner.
- [ ] Settings → save one real preference: it saves and stays after a reload.
- [ ] Workspace menu shows "Channeliam".
- [ ] Sign out returns to the login page, and the back button doesn't reveal data.
- [ ] Opening the preview in a private window without signing in goes straight to the login page.
- [ ] Supabase advisors (Security + Performance) still show 0 errors. I run this check.

**Then switch production:**

1. Merge the branch, so production builds the new code. Production is still in demo mode at this point.
2. **You** add the same four variables with scope **Production** and redeploy.
3. Repeat the first three checks on the production address.

## 7. Keeping a demo available (optional)

Once production is switched, the public address no longer shows the demo dataset. If sales or partners still need it, create a second Vercel project (for example `channeliam-demo`) from the same repository with **no** Supabase variables. It runs the unchanged demo build, with no sign-in and no access to the real database.

## 8. Inviting the team (after activation)

Until an `invite-member` Edge Function exists, inviting someone takes two steps:

1. **In the app**, Settings → Team → Invite (owner, or admin with MFA). This records the role.
2. **In the Supabase dashboard**, Authentication → Invite user, using the same email. This creates their login and sends the email (needs SMTP, B3).

The teammate opens the email link, sets a password, and accepts the invitation on `/accept-invite`. Admins must set up an authenticator.

Recommended follow-up: build the `invite-member` Edge Function, so step 2 happens automatically from the app.

## 9. What users will see after go-live (known limits)

| Area | Behaviour |
|---|---|
| Comments, profiles, leads | Empty until data arrives. YouTube/Meta collection and AI classification aren't built. Sources can be registered now; collection starts once the integrations exist. |
| Research Queue | Jobs can be queued, but they stay pending until the research worker exists. |
| Integrations | Shows status only; there are no Connect buttons. |
| CRM | Duplicate checks run between leads inside the workspace. There is no external CRM link. |
| Updates from teammates | Appear after a reload, on returning to the tab, or within 30 seconds. There is no live push (Realtime) yet. |
| Backups | Confirm the project is on a plan with daily backups / point-in-time recovery before real data accumulates (BACKEND_ARCHITECTURE §7). |

## 10. Approval checklist

| Step | Touches production? | Done by | Needs your OK |
|---|---|---|---|
| B1 code to repository | Repository only | You or me | ✅ |
| B4 hide Google button | Code only | Me | ✅ |
| Phase 1 Auth settings push | **Supabase config** | Me (CLI) | ✅ (after seeing the diff) |
| SMTP password entry | Supabase config | **You** | — |
| Phase 2 Preview variables | Vercel preview | **You** | — |
| Phase 3 owner + workspace | **Production data** (your real account only) | **You** (dashboard) | — |
| Phase 4 checks | Read-only, plus one settings save | You and me | — |
| Production variables + redeploy | **Live app** | **You** | ✅ (final go) |
| Rollback, if needed | Live app | You | — |
