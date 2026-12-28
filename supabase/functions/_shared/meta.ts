/**
 * Meta Graph API client for Facebook Pages and Instagram professional accounts.
 * Checked against Meta's documentation on 2026-12-26 (see docs/META_API_SETUP.md).
 *
 * Tokens travel in a header. The app secret and tokens appear in an address only where Meta
 * documents no other way (code exchange, token check); no address is ever logged or stored.
 * Names, pictures and profile links of commenters are never requested.
 */
import { ApiError, storable, withRetry } from './errors.ts';

export const GRAPH_VERSION = 'v27.0';
export type Provider = 'facebook' | 'instagram';

export interface MetaApp { id: string; secret: string; redirectUrl: string; configId?: string; webhooks: boolean }
export interface Page { id: string; name: string; token: string; tasks: string[]; instagram: { id: string; username: string } | null }
/** What the database keeps about a connection. `shared`: the other platform uses the same Page. */
export interface Connection { token: string; page_id: string; instagram_id: string | null; shared: boolean }
export interface Post {
  id: string; account_id: string | null; reel: boolean; text: string; url: string | null; published_at: string | null;
  like_count: number | null; comment_count: number | null;
}
export interface MetaComment {
  id: string; parent_id: string | null; author_id: string | null; text: string; published_at: string | null;
  like_count: number; reply_count: number | null;
}
export interface Listing<T> { items: T[]; next?: string }

const SCOPES: Record<Provider, string[]> = {
  facebook: ['pages_show_list', 'pages_read_engagement', 'pages_read_user_content'],
  instagram: ['instagram_basic', 'instagram_manage_comments', 'pages_show_list', 'pages_read_engagement'],
};
/** Receiving webhooks needs one more permission, so it is asked for only when webhooks are switched on. */
export const scopesFor = (provider: Provider, webhooks: boolean) => [...SCOPES[provider], ...(webhooks ? ['pages_manage_metadata'] : [])];

export async function hmac(secret: string, data: string | Uint8Array): Promise<Uint8Array> {
  const bytes = (v: string | Uint8Array) => (typeof v === 'string' ? new TextEncoder().encode(v) : v) as BufferSource;
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(data)));
}
export const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const id = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);
/** Meta's times (ISO text, or seconds in webhooks) as ISO text. Null when unreadable. */
export function time(v: unknown): string | null {
  const d = typeof v === 'number' ? new Date(v * 1000) : typeof v === 'string' ? new Date(v.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

/** Only the code numbers are used. Meta's texts can contain IDs, so they are never passed on. */
function toError(status: number, body: any): ApiError {
  const code = Number(body?.error?.code);
  if (code === 190 || code === 102) {
    return new ApiError('token_expired', 'Meta no longer accepts this connection. It was removed, has expired, or the password was changed. Reconnect the account.');
  }
  if ([4, 17, 32, 341, 613].includes(code) || (code >= 80000 && code <= 80014) || status === 429) {
    return new ApiError('rate_limited', "Meta's request limit is reached. Resume the import later.");
  }
  if (code === 368) return new ApiError('blocked', 'Meta has temporarily blocked this app because of a policy problem. Check the notices in the Meta App Dashboard.');
  if (code === 3 || code === 10 || (code >= 200 && code <= 299)) {
    return new ApiError('permission_missing', 'Meta has not granted a permission this needs. Reconnect and allow every permission, or check App Review.');
  }
  if (code === 101) return new ApiError('app_config', 'Meta does not accept the app ID or app secret of this server.');
  if (code === 1 || code === 2 || status >= 500) return new ApiError('meta_unavailable', 'Meta is temporarily unavailable.', true);
  if (code === 100 && Number(body?.error?.error_subcode) === 33) return new ApiError('not_found', 'Meta could not find this item.');
  return new ApiError('meta_error', `Meta refused the request (code ${Number.isFinite(code) ? code : status}).`);
}

export class MetaClient {
  /** Requests since the last takeUnits(), and in all. Failed ones count. */
  private units = 0;
  calls = 0;
  /** The highest share of Meta's limits that the last answers reported, in percent. */
  usage = 0;
  private readonly app: MetaApp;
  private readonly opts: { fetch?: typeof fetch; baseUrl?: string; wait?: (ms: number) => Promise<void> };

  constructor(app: MetaApp, opts: { fetch?: typeof fetch; baseUrl?: string; wait?: (ms: number) => Promise<void> } = {}) {
    this.app = app;
    this.opts = opts;
  }

  takeUnits(): number {
    const n = this.units;
    this.units = 0;
    return n;
  }

  private readUsage(headers: Headers) {
    const shares: number[] = [];
    const add = (o: any) => { for (const k of ['call_count', 'total_time', 'total_cputime']) if (typeof o?.[k] === 'number') shares.push(o[k]); };
    try { add(JSON.parse(headers.get('x-app-usage') ?? '{}')); } catch { /* unreadable: ignore */ }
    try {
      for (const list of Object.values(JSON.parse(headers.get('x-business-use-case-usage') ?? '{}'))) if (Array.isArray(list)) list.forEach(add);
    } catch { /* unreadable: ignore */ }
    if (shares.length > 0) this.usage = Math.max(...shares);
  }

  private request(path: string, params: Record<string, string | undefined>, token?: string, method = 'GET'): Promise<any> {
    return withRetry(async () => {
      const url = new URL(`${this.opts.baseUrl ?? `https://graph.facebook.com/${GRAPH_VERSION}`}/${path}`);
      for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
      if (token) url.searchParams.set('appsecret_proof', hex(await hmac(this.app.secret, token)));
      this.units++;
      this.calls++;
      let res: Response;
      let body: any;
      try {
        res = await (this.opts.fetch ?? fetch)(url, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(20_000), redirect: 'error' });
        body = await res.json().catch(() => null);
      } catch {
        throw new ApiError('meta_unavailable', 'Meta could not be reached.', true);
      }
      this.readUsage(res.headers);
      if (!res.ok || body?.error) throw toError(res.status, body);
      if (!body || typeof body !== 'object') throw new ApiError('meta_unavailable', 'Meta sent an unreadable answer.', true);
      return body;
    }, this.opts.wait);
  }

  /** The address of Meta's sign-in page. Holds no secret. */
  loginUrl(provider: Provider, state: string): string {
    const url = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
    const params = {
      client_id: this.app.id, redirect_uri: this.app.redirectUrl, state, response_type: 'code',
      ...(this.app.configId ? { config_id: this.app.configId } : { scope: scopesFor(provider, this.app.webhooks).join(','), auth_type: 'rerequest' }),
    };
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return url.toString();
  }

  /** Turns the one-time code into a token that lasts about 60 days. */
  async exchangeCode(code: string): Promise<string> {
    const app = { client_id: this.app.id, client_secret: this.app.secret };
    const refused = (e: unknown) => {
      // Code 100 here means the code was used before, is too old, or the return address differs.
      throw e instanceof ApiError && e.code === 'meta_error' ? new ApiError('login_failed', 'Meta did not accept the sign-in. Press Connect again. If it keeps failing, check the return address in the Meta App Dashboard.') : e;
    };
    const short = await this.request('oauth/access_token', { ...app, redirect_uri: this.app.redirectUrl, code }).catch(refused);
    const long = await this.request('oauth/access_token', { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token }).catch(refused);
    if (typeof long.access_token !== 'string') throw new ApiError('login_failed', 'Meta did not return a token. Press Connect again.');
    return long.access_token;
  }

  /** Asks Meta whose token this is, for which app, and what was really allowed. */
  async inspect(token: string): Promise<{ userId: string; scopes: string[]; accessUntil: string | null }> {
    const { data } = await this.request('debug_token', { input_token: token }, `${this.app.id}|${this.app.secret}`);
    if (!data?.is_valid || id(data.app_id) !== this.app.id || !id(data.user_id)) {
      throw new ApiError('login_failed', 'This sign-in does not belong to this app. Press Connect again.');
    }
    const until = [data.data_access_expires_at].filter((v) => typeof v === 'number' && v > 0);
    return { userId: id(data.user_id)!, scopes: Array.isArray(data.scopes) ? data.scopes.map(String) : [], accessUntil: until.length ? time(until[0]) : null };
  }

  /** The Pages this person has a role on, with the linked Instagram account. */
  async pages(token: string, provider: Provider): Promise<Page[]> {
    const pages: Page[] = [];
    let after: string | undefined;
    do {
      const body = await this.request('me/accounts', {
        fields: `id,name,access_token,tasks${provider === 'instagram' ? ',instagram_business_account{id,username}' : ''}`, limit: '100', after,
      }, token);
      for (const p of body.data ?? []) {
        const ig = p.instagram_business_account;
        if (id(p.id)) pages.push({
          id: id(p.id)!, name: storable(String(p.name ?? p.id)), token: String(p.access_token ?? ''), tasks: Array.isArray(p.tasks) ? p.tasks.map(String) : [],
          instagram: id(ig?.id) ? { id: id(ig.id)!, username: storable(String(ig.username ?? ig.id)) } : null,
        });
      }
      after = this.next(body);
    } while (after && pages.length < 1000);
    return pages;
  }

  /** Meta's own "next" address contains the token, so only the position is used. */
  private next(body: any): string | undefined {
    if (!body?.paging?.next) return undefined;
    const after = body.paging.cursors?.after ?? new URL(body.paging.next).searchParams.get('after');
    if (!after) throw new ApiError('meta_error', 'Meta sent a list that cannot be continued.');
    return after;
  }

  /** The connected account as Meta sees it now. For Instagram, also whether the Page still leads to it. */
  async account(provider: Provider, config: { page_id: string; instagram_id?: string | null }, token: string): Promise<{ label: string }> {
    if (provider === 'facebook') {
      const page = await this.request(config.page_id, { fields: 'id,name' }, token);
      return { label: storable(String(page.name ?? page.id)) };
    }
    const page = await this.request(config.page_id, { fields: 'instagram_business_account{id,username}' }, token);
    if (id(page.instagram_business_account?.id) !== config.instagram_id) {
      throw new ApiError('account_mismatch', 'The Facebook Page is no longer linked to this Instagram account. Link them again in Instagram, then reconnect.');
    }
    return { label: `@${storable(String(page.instagram_business_account.username ?? config.instagram_id))}` };
  }

  /** One page of the account's own published posts, newest first. */
  async posts(provider: Provider, accountId: string, token: string, after?: string): Promise<Listing<Post>> {
    if (provider === 'instagram') {
      const body = await this.request(`${accountId}/media`, { fields: 'id,caption,media_product_type,permalink,timestamp,like_count,comments_count', limit: '50', after }, token);
      return {
        items: (body.data ?? []).filter((m: any) => id(m.id) && !['STORY', 'AD'].includes(m.media_product_type)).map((m: any): Post => ({
          id: id(m.id)!, account_id: accountId, reel: m.media_product_type === 'REELS', text: storable(m.caption ?? ''), url: m.permalink ?? null,
          published_at: time(m.timestamp), like_count: count(m.like_count), comment_count: count(m.comments_count),
        })),
        next: this.next(body),
      };
    }
    const body = await this.request(`${accountId}/feed`, {
      fields: 'id,message,created_time,permalink_url,is_published,is_hidden,from{id},reactions.limit(0).summary(true),comments.limit(0).filter(stream).summary(true)', limit: '50', after,
    }, token);
    return {
      // The feed also holds posts that visitors wrote. Only the Page's own are read.
      items: (body.data ?? []).filter((p: any) => id(p.id) && id(p.from?.id) === accountId && p.is_published !== false && p.is_hidden !== true).map((p: any): Post => ({
        id: id(p.id)!, account_id: accountId, reel: false, text: storable(p.message ?? ''), url: p.permalink_url ?? null, published_at: time(p.created_time),
        like_count: count(p.reactions?.summary?.total_count), comment_count: count(p.comments?.summary?.total_count),
      })),
      next: this.next(body),
    };
  }

  private igComment(c: any, parentId: string | null): MetaComment {
    return {
      id: id(c.id)!, parent_id: parentId, author_id: id(c.from?.id), text: storable(c.text ?? ''), published_at: time(c.timestamp),
      like_count: count(c.like_count) ?? 0, reply_count: null,
    };
  }

  /** One page of comments. `more` lists comments whose replies did not fit in the answer (Instagram). */
  async comments(provider: Provider, postId: string, token: string, after?: string): Promise<Listing<MetaComment> & { more: { id: string; page: string }[] }> {
    if (provider === 'facebook') {
      const body = await this.request(`${postId}/comments`, { filter: 'stream', fields: 'id,message,created_time,from{id},parent{id},like_count,comment_count', limit: '100', after }, token);
      return {
        items: (body.data ?? []).filter((c: any) => id(c.id)).map((c: any): MetaComment => ({
          id: id(c.id)!, parent_id: id(c.parent?.id), author_id: id(c.from?.id), text: storable(c.message ?? ''), published_at: time(c.created_time),
          like_count: count(c.like_count) ?? 0, reply_count: count(c.comment_count),
        })),
        more: [], next: this.next(body),
      };
    }
    const body = await this.request(`${postId}/comments`, { fields: 'id,text,timestamp,like_count,from{id},replies.limit(50){id,text,timestamp,like_count,from{id}}', limit: '50', after }, token);
    const items: MetaComment[] = [];
    const more: { id: string; page: string }[] = [];
    for (const c of body.data ?? []) {
      if (!id(c.id)) continue;
      const replies = (c.replies?.data ?? []).filter((r: any) => id(r.id));
      items.push(this.igComment(c, null), ...replies.map((r: any) => this.igComment(r, id(c.id))));
      const page = this.next(c.replies);
      if (page) more.push({ id: id(c.id)!, page });
    }
    return { items, more, next: this.next(body) };
  }

  async replies(commentId: string, token: string, after?: string): Promise<Listing<MetaComment>> {
    const body = await this.request(`${commentId}/replies`, { fields: 'id,text,timestamp,like_count,from{id}', limit: '50', after }, token);
    return { items: (body.data ?? []).filter((r: any) => id(r.id)).map((r: any) => this.igComment(r, commentId)), next: this.next(body) };
  }

  async exists(itemId: string, token: string): Promise<boolean> {
    try {
      await this.request(itemId, { fields: 'id' }, token);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not_found') return false;
      throw error;
    }
  }

  /** Lets Meta send events of this Page. Which Instagram events arrive is chosen in the App Dashboard. */
  async subscribe(pageId: string, token: string): Promise<void> {
    await this.request(`${pageId}/subscribed_apps`, { subscribed_fields: 'feed' }, token, 'POST');
  }
  async unsubscribe(pageId: string, token: string): Promise<void> {
    await this.request(`${pageId}/subscribed_apps`, {}, token, 'DELETE');
  }
}
