/**
 * YouTube Data API v3 client: public data with an API key.
 * The key travels in a header, so it can never appear in a logged URL.
 */
import { ApiError, storable, withRetry } from './errors.ts';

export interface Channel {
  channel_id: string; title: string; handle: string | null; uploads_playlist_id: string; thumbnail_url: string | null;
}
export interface Video {
  id: string; title: string; description: string; thumbnail_url: string | null; channel_id: string; channel_title: string;
  published_at: string; view_count: number | null; like_count: number | null; comment_count: number | null;
}
export interface YouTubeComment {
  id: string; parent_id: string | null; author_name: string | null; author_channel_id: string | null;
  author_avatar_url: string | null; text: string; published_at: string; updated_at: string | null;
  like_count: number; reply_count: number | null;
}

const count = (v: unknown): number | null => {
  const n = v === undefined || v === null ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Accepts a channel ID, an @handle, or a channel URL containing either. */
export function parseChannelInput(input: string): { id: string } | { forHandle: string } {
  const text = String(input ?? '').trim();
  const id = text.match(/(?:^|\/channel\/)(UC[A-Za-z0-9_-]{22})(?:$|[/?#])/);
  if (id) return { id: id[1] };
  const handle = text.match(/^(?:(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/)?(@[^\s/?#]{3,60})(?:$|[/?#])/);
  if (handle) return { forHandle: handle[1] };
  throw new ApiError('invalid_channel', 'Enter a channel ID (it starts with "UC" and has 24 characters) or an @handle.');
}

export const accessDenied = () => new ApiError('access_denied',
  'YouTube refused this API key or its Google Cloud project. Check the project in Google Cloud for a suspension or a notice, then resume.');

function toError(status: number, body: any): ApiError {
  const e = body?.error ?? {};
  const reasons = [
    ...(e.errors ?? []).map((x: any) => x?.reason), ...(e.details ?? []).map((x: any) => x?.reason), e.status,
  ].filter(Boolean) as string[];
  const is = (...names: string[]) => reasons.some((r) => names.includes(r));

  if (is('quotaExceeded', 'dailyLimitExceeded')) {
    return new ApiError('quota_exhausted', "YouTube's daily quota for this API key is used up. It resets at midnight Pacific time; resume the sync after that.");
  }
  if (is('keyInvalid', 'API_KEY_INVALID') || /api key (not valid|expired)/i.test(e.message ?? '')) {
    return new ApiError('invalid_key', 'YouTube rejected the API key. Check the YOUTUBE_API_KEY secret.');
  }
  if (is('accessNotConfigured', 'SERVICE_DISABLED')) {
    return new ApiError('api_not_enabled', 'YouTube Data API v3 is not enabled for the Google Cloud project of this API key.');
  }
  if (is('ipRefererBlocked') || reasons.some((r) => /^API_KEY_.*BLOCKED$/.test(r))) {
    return new ApiError('invalid_key', "The API key's restrictions block this server. Restrict the key by API (YouTube Data API v3), not by website or IP address.");
  }
  if (is('commentsDisabled')) return new ApiError('comments_disabled', 'Comments are turned off for this video.');
  if (is('invalidPageToken')) return new ApiError('invalid_page', 'YouTube no longer accepts the saved page.');
  if (is('rateLimitExceeded', 'userRateLimitExceeded', 'processingFailure') || status === 429 || status >= 500) {
    return new ApiError('youtube_unavailable', 'YouTube is temporarily unavailable or limiting requests.', true);
  }
  if (status === 404) return new ApiError('not_found', 'YouTube could not find this item.');
  // Google names the cause of a refusal that concerns the project or key (suspended, billing, not allowed).
  if (status === 403 && (e.details ?? []).some((x: any) => x?.reason)) return accessDenied();
  if (status === 403) return new ApiError('forbidden', 'YouTube does not allow access to this item (private or restricted).');
  return new ApiError('youtube_error', `YouTube refused the request (status ${status}).`);
}

export class YouTubeClient {
  /** Units used since the last takeUnits(). Every request costs 1, including failed ones. */
  private units = 0;
  calls = 0;
  private readonly key: string;
  private readonly opts: { fetch?: typeof fetch; baseUrl?: string; wait?: (ms: number) => Promise<void> };

  constructor(key: string, opts: { fetch?: typeof fetch; baseUrl?: string; wait?: (ms: number) => Promise<void> } = {}) {
    this.key = key;
    this.opts = opts;
  }

  takeUnits(): number {
    const n = this.units;
    this.units = 0;
    return n;
  }

  private get(resource: string, params: Record<string, string | undefined>): Promise<any> {
    const url = new URL(`${this.opts.baseUrl ?? 'https://youtube.googleapis.com/youtube/v3'}/${resource}`);
    for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
    return withRetry(async () => {
      this.units++;
      this.calls++;
      let res: Response;
      let body: any;
      try {
        res = await (this.opts.fetch ?? fetch)(url, { headers: { 'x-goog-api-key': this.key }, signal: AbortSignal.timeout(20_000) });
        body = await res.json().catch(() => null);
      } catch {
        throw new ApiError('youtube_unavailable', 'YouTube could not be reached.', true);
      }
      if (!res.ok) throw toError(res.status, body);
      if (!body || typeof body !== 'object') throw new ApiError('youtube_unavailable', 'YouTube sent an unreadable answer.', true);
      return body;
    }, this.opts.wait);
  }

  async channel(by: { id: string } | { forHandle: string }): Promise<Channel> {
    const body = await this.get('channels', { part: 'snippet,contentDetails', ...by });
    const c = body.items?.[0];
    const uploads = c?.contentDetails?.relatedPlaylists?.uploads;
    if (!c || !uploads) throw new ApiError('channel_not_found', 'No YouTube channel was found for this ID or handle.');
    return {
      channel_id: c.id, title: storable(c.snippet?.title ?? c.id), handle: c.snippet?.customUrl ?? null,
      uploads_playlist_id: uploads, thumbnail_url: c.snippet?.thumbnails?.default?.url ?? null,
    };
  }

  /** One page (50) of the channel's uploads. */
  async uploads(playlistId: string, page?: string): Promise<{ items: { id: string; published_at: string | null }[]; next?: string }> {
    const body = await this.get('playlistItems', { part: 'contentDetails', playlistId, maxResults: '50', pageToken: page });
    return {
      items: (body.items ?? []).map((i: any) => ({ id: i.contentDetails?.videoId, published_at: i.contentDetails?.videoPublishedAt ?? null }))
        .filter((i: { id?: string }) => i.id),
      next: body.nextPageToken,
    };
  }

  async videos(ids: string[]): Promise<Video[]> {
    if (ids.length === 0) return [];
    const body = await this.get('videos', { part: 'snippet,statistics', id: ids.join(',') });
    return (body.items ?? []).map((v: any): Video => {
      const t = v.snippet?.thumbnails ?? {};
      return {
        id: v.id, title: storable(v.snippet?.title ?? ''), description: storable(v.snippet?.description ?? ''),
        thumbnail_url: (t.medium ?? t.high ?? t.default)?.url ?? null,
        channel_id: v.snippet?.channelId, channel_title: storable(v.snippet?.channelTitle ?? ''), published_at: v.snippet?.publishedAt,
        view_count: count(v.statistics?.viewCount), like_count: count(v.statistics?.likeCount),
        comment_count: count(v.statistics?.commentCount),
      };
    });
  }

  private comment(c: any, replyCount: number | null): YouTubeComment {
    const s = c.snippet ?? {};
    return {
      id: c.id, parent_id: s.parentId ?? null, author_name: s.authorDisplayName ? storable(s.authorDisplayName) : null,
      author_channel_id: s.authorChannelId?.value || null, author_avatar_url: s.authorProfileImageUrl || null,
      text: storable(s.textOriginal ?? s.textDisplay ?? ''), published_at: s.publishedAt, updated_at: s.updatedAt ?? null,
      like_count: count(s.likeCount) ?? 0, reply_count: replyCount,
    };
  }

  /** One page (up to 100) of threads. `incomplete` lists threads with more replies than YouTube included. */
  async commentThreads(videoId: string, page?: string, size = 100): Promise<{ comments: YouTubeComment[]; incomplete: string[]; next?: string }> {
    const body = await this.get('commentThreads', {
      part: 'snippet,replies', videoId, maxResults: String(size), order: 'time', textFormat: 'plainText', pageToken: page,
    });
    const comments: YouTubeComment[] = [];
    const incomplete: string[] = [];
    for (const thread of body.items ?? []) {
      const top = thread.snippet?.topLevelComment;
      if (!top?.id) continue;
      const total = count(thread.snippet.totalReplyCount) ?? 0;
      const replies = thread.replies?.comments ?? [];
      comments.push(this.comment(top, total), ...replies.map((r: any) => this.comment({ ...r, snippet: { ...r.snippet, parentId: top.id } }, null)));
      if (total > replies.length) incomplete.push(top.id);
    }
    return { comments, incomplete, next: body.nextPageToken };
  }

  async replies(parentId: string, page?: string): Promise<{ comments: YouTubeComment[]; next?: string }> {
    const body = await this.get('comments', { part: 'snippet', parentId, maxResults: '100', textFormat: 'plainText', pageToken: page });
    return {
      comments: (body.items ?? []).filter((c: any) => c.id).map((c: any) => this.comment({ ...c, snippet: { ...c.snippet, parentId } }, null)),
      next: body.nextPageToken,
    };
  }
}
