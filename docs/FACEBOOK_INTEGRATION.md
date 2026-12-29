# Facebook Page integration

Status 2026-12-26: built and tested **locally with a fake Meta server**. Not deployed, never run against the real Meta. Setup: [META_API_SETUP.md](META_API_SETUP.md).

## What it does

Reads the posts of **one** Facebook Page per workspace, with their public comments and replies. It cannot post, reply, hide or delete. It never reads personal profiles, groups, other Pages, visitor posts, or unpublished posts.

## Who can do what

| Action | Role |
|---|---|
| Connect, reconnect, choose the Page | Owner, with two-step verification |
| Test, disconnect | Owner and admin, with two-step verification |
| Import during the pilot | Owner, and only when importing is switched on |
| See status, totals and history | Every member of the workspace |

The database checks all of this again. Hidden buttons are only a convenience.

## Connecting

1. **Connect** opens Meta's sign-in page. The address holds a random state that works once, for 10 minutes, for that person and workspace.
2. Meta returns to `/integrations` with a one-time code. The app removes it from the address bar and gives it to `facebook-oauth`.
3. The function uses up the state first, then exchanges the code, and checks that the token belongs to our app and that every permission was given.
4. The owner chooses a Page. Pages without the right to moderate are shown with the reason and cannot be chosen.
5. Only that Page's token is kept, encrypted in Supabase Vault. The person's own token is deleted at that moment. If nobody chooses a Page, it stops working here after 30 minutes and the next nightly run deletes it.

**Reconnect** repeats this. Imported data stays.

**Disconnect** stops a running import and deletes the token. A tick box also deletes everything imported.

## Importing

| | |
|---|---|
| Posts | `/{page-id}/feed`, 50 per request, newest first |
| Comments and replies | `/{post-id}/comments?filter=stream`, 100 per request |
| Pilot limits | Both dates, at most 31 days, 1 or 2 posts, at most 100 comments |
| Incremental | An unchanged post is not read again. A changed or older one is |
| Resume | The position is saved with the data, so a stopped job continues without repeats |
| Duplicates | Prevented by unique keys in the database |
| Meta's limits | Stops at 80% usage or on a limit error. Resume later |
| Own limit | 8,000 requests per workspace per day |
| Short outages | Retried with increasing waits |

Meta returns only about 600 ranked posts per year for a Page, so old posts can be missing.

## What is stored

| Stored | Not stored |
|---|---|
| Post: text, link, ID, date, number of reactions and comments | Pictures, videos, who reacted |
| Comment: text, ID, date, likes, number of replies, which comment it answers | Commenter's name, picture, profile link, account ID |
| Commenter: a one-way code, shown as "Facebook commenter 3fa9c1" | |

The code shows that two comments came from the same account, so it is **pseudonymous, not anonymous**. Comment text can itself contain personal details.

Meta leaves out the commenter in some cases. Such a comment gets its own code and is marked as unknown.

## Messages

| Card or job shows | Meaning | What to do |
|---|---|---|
| Token Expired | Password changed, app removed, or about 90 days passed | Reconnect |
| Permission Required | A permission is missing | Reconnect and allow all, or check App Review |
| Error | Meta blocked the app, the app ID or secret is wrong, or the account is gone | Read the message on the card |
| *Job:* request limit | Meta's limit, or our own daily one, is reached | Resume in about an hour, or tomorrow |
| Importing is switched off | The workspace switch is off | Waits for the privacy and legal approval |

## Code

[facebook-oauth](../supabase/functions/facebook-oauth/index.ts), [facebook-sync](../supabase/functions/facebook-sync/index.ts), [meta.ts](../supabase/functions/_shared/meta.ts), [meta-actions.ts](../supabase/functions/_shared/meta-actions.ts), [meta-sync.ts](../supabase/functions/_shared/meta-sync.ts), [migration 0021](../supabase/migrations/20261226000021_meta_integration.sql)
