/**
 * Test support: fake YouTube and Gemini HTTP servers, and a database adapter that calls
 * the real SQL functions through psql. Nothing here contacts Google or Supabase.
 *
 * Needs a migrated throwaway database (run-db-tests.sh 15 --shim leaves one behind):
 *   TEST_DB_URL  its name must start with channeliam_test
 *   PSQL         path to psql (default: psql)
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { DbError, type Rpc } from '../../functions/_shared/jobs.ts';

const DB = process.env.TEST_DB_URL ?? 'postgresql://postgres@127.0.0.1:55432/channeliam_test';
if (!/@(127\.0\.0\.1|localhost):\d+\/channeliam_test\w*$/.test(DB)) throw new Error('Refusing to run: not a local test database');

/** Runs SQL in one transaction. Sent through stdin: Windows would mangle non-Latin text in arguments. */
export function sql(text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.PSQL ?? 'psql', [DB, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-1', '-f', '-'],
      { env: { ...process.env, PGCLIENTENCODING: 'UTF8' } });
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) return resolve(Buffer.concat(out).toString('utf8').trim());
      const m = err.match(/ERROR:\s+(\w{5}): (.*)/);
      reject(new DbError(m?.[1] ?? 'unknown', m?.[2] ?? err));
    });
    p.stdin.end(text);
  });
}

const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
const literal = (v: unknown): string => {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string')) return quote(`{${v.join(',')}}`);
  return quote(typeof v === 'object' ? JSON.stringify(v) : String(v));
};
const rpcAs = (setup: string): Rpc => async (name, args) => {
  const params = Object.entries(args).map(([k, v]) => `${k} => ${literal(v)}`).join(', ');
  const out = await sql(`${setup} select public.${name}(${params});`);
  if (out === '') return null as any;
  try { return JSON.parse(out); } catch { return out as any; }
};
export const admin: Rpc = rpcAs('set local role service_role;');
export const userRpc = (id: string, aal = 'aal2'): Rpc =>
  rpcAs(`set local role authenticated; set local "request.jwt.claims" = ${quote(JSON.stringify({ sub: id, role: 'authenticated', aal }))};`);

/** PostgREST-shaped client over an Rpc, for the request handler. */
export const client = (rpc: Rpc) => ({
  rpc: async (name: string, args: Record<string, unknown>) => {
    try { return { data: await rpc(name, args), error: null }; }
    catch (e: any) { return { data: null, error: { code: e.code, message: e.message } }; }
  },
});

/** A new workspace with an owner and a viewer, so tests never see each other's data. Not in pilot mode unless asked. */
export async function workspace(pilot = false) {
  const [ws, owner, viewer] = [randomUUID(), randomUUID(), randomUUID()];
  await sql(`set local role supabase_auth_admin;
    insert into auth.users (id, email, email_confirmed_at) values ('${owner}', '${owner}@example.com', now()), ('${viewer}', '${viewer}@example.com', now());
    reset role;
    insert into public.workspaces (id, name, slug) values ('${ws}', 'Test', 'w-${ws}');
    insert into public.workspace_members (workspace_id, user_id, role) values ('${ws}', '${owner}', 'owner'), ('${ws}', '${viewer}', 'viewer');
    ${pilot ? '' : `update public.integrations set pilot_mode = false, store_commenter_names = true where workspace_id = '${ws}' and provider = 'youtube';`}`);
  return { ws, owner, viewer, user: userRpc(owner) };
}

export interface FakeServer { url: string; requests: { path: string; query: URLSearchParams; headers: http.IncomingHttpHeaders; body: any }[]; close(): void }
export function serve(respond: (path: string, query: URLSearchParams, body: any, headers: http.IncomingHttpHeaders) => { status?: number; body: unknown }): Promise<FakeServer> {
  const requests: FakeServer['requests'] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const url = new URL(req.url!, 'http://x');
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    requests.push({ path: url.pathname, query: url.searchParams, headers: req.headers, body });
    const r = respond(url.pathname, url.searchParams, body, req.headers);
    res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }).end(typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${(server.address() as any).port}`, requests, close: () => { server.closeAllConnections(); server.close(); },
  })));
}

export const CHANNEL = 'UCaaaaaaaaaaaaaaaaaaaaaa';
export const ytError = (status: number, reason: string, message = 'secret-detail') => ({ status, body: { error: { code: status, message, errors: [{ reason }] } } });

export interface FakeComment { id: string; text: string; author?: string | null; channel?: string | null; replies?: FakeComment[] }
export interface FakeVideo { id: string; date: string; comments?: FakeComment[]; error?: () => ReturnType<typeof ytError> | null }

/** A small YouTube: real response shapes, real paging, only `inline` replies per thread. */
export function fakeYouTube(videos: FakeVideo[], o: { pageSize?: number; inline?: number; fail?: (path: string, q: URLSearchParams) => any } = {}) {
  const size = o.pageSize ?? 2;
  const page = <T>(items: T[], q: URLSearchParams) => {
    const start = Number(q.get('pageToken')?.slice(1) ?? 0);
    return { items: items.slice(start, start + size), ...(start + size < items.length ? { nextPageToken: `t${start + size}` } : {}) };
  };
  const snippet = (c: FakeComment) => ({
    ...(c.author === null ? {} : { authorDisplayName: c.author ?? '@someone' }), ...(c.channel ? { authorChannelId: { value: c.channel } } : {}),
    textDisplay: c.text, textOriginal: c.text, likeCount: 1, publishedAt: '2026-03-05T10:00:00Z', updatedAt: '2026-03-05T10:00:00Z',
  });
  const reply = (c: FakeComment, parentId: string) => ({ id: c.id, snippet: { ...snippet(c), parentId } });
  return serve((path, q, _b, headers) => {
    const failed = o.fail?.(path, q);
    if (failed) return failed;
    if (headers['x-goog-api-key'] !== 'good-key') return ytError(400, 'badRequest', 'API key not valid. Please pass a valid API key.');
    switch (path) {
      case '/channels':
        return { body: q.get('id') === CHANNEL || q.get('forHandle') === '@channeliam'
          ? { items: [{ id: CHANNEL, snippet: { title: 'Test Channel', customUrl: '@channeliam' }, contentDetails: { relatedPlaylists: { uploads: 'UUaaaaaaaaaaaaaaaaaaaaaa' } } }] }
          : { pageInfo: { totalResults: 0 } } };
      case '/playlistItems':
        return { body: page(videos.map((v) => ({ contentDetails: { videoId: v.id, videoPublishedAt: `${v.date}T10:00:00Z` } })), q) };
      case '/videos':
        return { body: { items: videos.filter((v) => q.get('id')!.split(',').includes(v.id))
          // A video deleted during the sync: listed at first, gone when asked for alone.
          .filter((v) => q.get('id')!.includes(',') || v.error?.()?.status !== 404).map((v) => ({
          id: v.id, snippet: { title: `Video ${v.id}`, description: 'd', channelId: CHANNEL, channelTitle: 'Test Channel', publishedAt: `${v.date}T10:00:00Z`, thumbnails: { medium: { url: 'https://i.ytimg.com/x.jpg' } } },
          statistics: { viewCount: '100', ...(v.comments ? { commentCount: String(v.comments.reduce((n, c) => n + 1 + (c.replies?.length ?? 0), 0)) } : {}) },
        })) } };
      case '/commentThreads': {
        const v = videos.find((x) => x.id === q.get('videoId'));
        if (!v) return ytError(404, 'videoNotFound');
        const e = v.error?.();
        if (e) return e;
        const p = page(v.comments ?? [], q);
        return { body: { ...p, items: p.items.map((c) => ({ id: c.id, snippet: { totalReplyCount: c.replies?.length ?? 0, topLevelComment: { id: c.id, snippet: snippet(c) } },
          ...(c.replies?.length ? { replies: { comments: c.replies.slice(0, o.inline ?? 1).map((r) => reply(r, c.id)) } } : {}) })) } };
      }
      case '/comments': {
        const c = videos.flatMap((v) => v.comments ?? []).find((x) => x.id === q.get('parentId'));
        const p = page(c?.replies ?? [], q);
        return { body: { ...p, items: p.items.map((r) => reply(r, c!.id)) } };
      }
    }
    return { status: 404, body: {} };
  });
}
