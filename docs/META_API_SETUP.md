# Meta app setup

How to set up the Meta Developer app for the Facebook and Instagram integration. Checked against Meta's documentation on 2026-12-26, Graph API **v27.0**. Meta changes its dashboard often, so menu names may differ.

**Nothing here has been done yet.** Never put a secret in chat, in git or in a `VITE_` variable.

## 1. Before you start

| You need | Why |
|---|---|
| A Meta developer account with two-factor sign-in | Owns the app |
| A Meta Business portfolio that owns the Channeliam Page | Business Verification |
| The Facebook Page, with a role that allows moderating it | Reading other people's comments needs the `MODERATE` task |
| An Instagram **Business or Creator** account linked to that Page | Personal accounts are not supported by this API |
| An approved, public privacy policy | Meta requires its address. **Ours is still a draft and not published** |

## 2. Create the app

1. Open <https://developers.facebook.com/apps> and create an app of type **Business**, linked to the business portfolio.
2. Add **Facebook Login** (or **Facebook Login for Business**) and **Webhooks**. For Instagram, choose the API **with Facebook Login**, not the one with Instagram Login.
3. Under *App settings → Basic*, fill in the privacy policy address, the category, the icon and the contact address.

## 3. Sign-in (OAuth)

| Setting | Value |
|---|---|
| Client OAuth login, Web OAuth login | On |
| Enforce HTTPS, strict mode for redirect URIs | On |
| Valid OAuth redirect URI | `https://channel-intelligence-ten.vercel.app/integrations` |
| Login with the JavaScript SDK, embedded browser login | Off |
| Require app secret (*App settings → Advanced*) | On. The server sends a proof with every request |

The redirect address must equal `META_REDIRECT_URL` character for character.

With **Facebook Login for Business**, create one configuration for Facebook and one for Instagram, each with the permissions below and a *User access token*. Put their IDs in `META_FACEBOOK_CONFIG_ID` and `META_INSTAGRAM_CONFIG_ID`. With normal Facebook Login, leave both out.

## 4. Permissions

| Permission | Facebook | Instagram | Used for |
|---|---|---|---|
| `pages_show_list` | ✓ | ✓ | List the Pages of the person who connects |
| `pages_read_engagement` | ✓ | ✓ | Read the Page's posts and its Instagram link |
| `pages_read_user_content` | ✓ | see note | Read comments on the Page |
| `instagram_basic` | | ✓ | Read the account, its posts and Reels |
| `instagram_manage_comments` | | ✓ | Read comments and replies |
| `pages_manage_metadata` | webhooks only | webhooks only | Subscribe the Page to webhooks |

- **Note:** Meta lists `pages_read_user_content` as a dependency of `instagram_basic`. The app does not ask for it on the Instagram sign-in. If the App Dashboard insists, add it to the Instagram login configuration.
- `pages_manage_metadata` was not in the original list. It is asked for only when `META_WEBHOOKS=on`.
- `instagram_manage_comments` would also allow writing. The app has no code that writes, hides or deletes comments.
- A permission that is unused for 90 days must be granted again.

## 5. App Review

Meta gives **Standard Access** for people with a role on the app, and **Advanced Access** after App Review and Business Verification. Instagram comment webhooks need Advanced Access and a Live app. Check in the App Dashboard whether Standard Access is enough for reading comments on your own Page, and plan for Advanced Access.

App Review usually asks for:

- Business Verification of the portfolio.
- For each permission, a reason and a screen recording: Integrations → Connect → choose the Page → import → Comments.
- A test sign-in for the reviewer. Use a separate workspace with test data, never the production workspace.
- Answers about data handling, storage place, deletion and processors (Supabase, Vercel).

Suggested reason: *"Our team reads the comments on our own Page and Instagram account to understand what our audience asks for. Commenters are stored under one-way codes. We do not build profiles, score people, sell data or advertise with it."*

## 6. Server secrets

Set them yourself at <https://supabase.com/dashboard/project/aksyfxqvhioespcankxu/functions/secrets>. The website needs **no** new variable, and Vercel gets nothing.

| Secret | Required | Value |
|---|---|---|
| `META_APP_ID` | Yes | *App settings → Basic* |
| `META_APP_SECRET` | Yes | *App settings → Basic* |
| `META_REDIRECT_URL` | Yes | `https://channel-intelligence-ten.vercel.app/integrations` |
| `META_WEBHOOK_VERIFY_TOKEN` | Yes, for `meta-webhook` | A long random word you make up, for example with a password manager |
| `META_FACEBOOK_CONFIG_ID`, `META_INSTAGRAM_CONFIG_ID` | Only with Login for Business | IDs from step 3 |
| `META_WEBHOOKS` | No | `on` switches live updates on. Leave it out at first |

## 7. Webhooks and callbacks

All three use one address: `https://aksyfxqvhioespcankxu.supabase.co/functions/v1/meta-webhook`

| Dashboard field | When |
|---|---|
| **Data deletion request URL** | Always, before the first connection |
| **Deauthorize callback URL** | Always, before the first connection |
| **Webhooks** callback URL, with the verify token | Only when live updates are wanted |

For live updates, subscribe object **Page** to field `feed`, and object **Instagram** to field `comments`. Then set `META_WEBHOOKS=on` and let the owner reconnect, so that the extra permission is granted and the Page is subscribed.

Deploy `meta-webhook` and set the secrets first: Meta checks the address as soon as you save it.

## 8. Official pages

- [Access tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens) and [manual login flow](https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow)
- [Permissions reference](https://developers.facebook.com/docs/permissions)
- [Page feed](https://developers.facebook.com/docs/graph-api/reference/page/feed) and [comments](https://developers.facebook.com/docs/graph-api/reference/object/comments)
- [Instagram Platform](https://developers.facebook.com/docs/instagram-platform)
- [Webhooks](https://developers.facebook.com/docs/graph-api/webhooks/getting-started) and [data deletion callback](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback)
- [Rate limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting) and [Platform Terms](https://developers.facebook.com/terms)
