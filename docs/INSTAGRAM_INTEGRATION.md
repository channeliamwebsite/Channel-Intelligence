# Instagram integration

Status 2026-12-26: built and tested **locally with a fake Meta server**. Not deployed, never run against the real Meta. Setup: [META_API_SETUP.md](META_API_SETUP.md).

Roles, sign-in, reconnect, disconnect, resume, limits, messages and storage rules are the same as in [FACEBOOK_INTEGRATION.md](FACEBOOK_INTEGRATION.md). This page lists what differs.

## Which accounts work

Only **Business or Creator** accounts that are linked to a Facebook Page. Personal accounts, private data, direct messages and other people's accounts are not supported.

The owner connects **through the Facebook Page**:

1. Sign in at Meta and allow the Instagram permissions.
2. The app lists the Pages with the linked Instagram account. A Page without one is shown with the reason and cannot be chosen.
3. Before saving, and at every **Test Connection**, the app asks Meta whether the Page still leads to the same Instagram account. If not, the card says so.

Facebook and Instagram are two separate connections. Disconnecting one leaves the other alone, also when both use the same Page.

## Importing

| | |
|---|---|
| Posts and Reels | `/{ig-user-id}/media`, 50 per request. Stories and ads are skipped |
| Comments | `/{ig-media-id}/comments`, 50 per request, with up to 50 replies each |
| Further replies | `/{ig-comment-id}/replies`, page by page |
| Types | Reels are stored as "Instagram Reel", everything else as "Instagram Post" (new, migration 0020) |

Limits set by Meta:

- At most the 10,000 newest posts.
- Comments cannot be filtered by date, so a changed post is read completely.
- If the account hides the number of likes, the app stores "unknown", not 0.

## Live updates

Instagram comment webhooks need Advanced Access and a Live app. Meta sends **no** event when an Instagram comment is deleted. Such a comment disappears when the post is next read completely, or at the latest 28 days after it was last confirmed.

## What is stored

As for Facebook. The username of **our own** connected account is kept for the card. Usernames of commenters are never requested. Webhook messages contain them, and they are dropped before anything is saved.

## Code

[instagram-oauth](../supabase/functions/instagram-oauth/index.ts), [instagram-sync](../supabase/functions/instagram-sync/index.ts), and the shared files listed for Facebook. The new type is in [migration 0020](../supabase/migrations/20261226000020_instagram_post_type.sql).
