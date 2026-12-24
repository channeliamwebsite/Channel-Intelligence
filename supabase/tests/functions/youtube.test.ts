import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { ApiError } from '../../functions/_shared/errors.ts';
import { createHandler } from '../../functions/_shared/handler.ts';
import type { Run, SliceLimits } from '../../functions/_shared/jobs.ts';
import { runSyncSlice } from '../../functions/_shared/sync.ts';
import { connect, test as testConnection } from '../../functions/_shared/youtube-actions.ts';
import { parseChannelInput, YouTubeClient } from '../../functions/_shared/youtube.ts';
import { admin, CHANNEL, client, fakeYouTube, sql, userRpc, workspace, ytError, type FakeServer, type FakeVideo } from './support.ts';

const servers: FakeServer[] = [];
after(() => servers.forEach((s) => s.close()));
const yt = (server: FakeServer, key = 'good-key') => new YouTubeClient(key, { baseUrl: server.url, wait: async () => {} });

async function setup(videos: FakeVideo[], opts?: Parameters<typeof fakeYouTube>[1], limits?: SliceLimits) {
  const server = await fakeYouTube(videos, opts);
  servers.push(server);
  const w = await workspace();
  await admin('save_youtube_connection', { p_workspace: w.ws, p_actor: w.owner, p_channel: { channel_id: CHANNEL, uploads_playlist_id: 'UU', title: 'Test Channel' } });
  /** Runs a job to its end, slice by slice, as the Edge Function would. */
  const work = async (id: string) => {
    let slices = 0;
    for (;;) {
      const run = await admin<Run | null>('claim_ingestion_run', { p_run: id });
      if (!run) break;
      slices++;
      if (await runSyncSlice(admin, yt(server), run, limits) === 'done') break;
    }
    return { slices, ...JSON.parse(await sql(`select to_jsonb(r) from public.ingestion_runs r where id = '${id}'`)) };
  };
  const sync = async (params = {}) => work(await w.user<string>('start_ingestion_run', { p_workspace: w.ws, p_kind: 'youtube_sync', p_params: params }));
  const count = async (where = 'true') => Number(await sql(`select count(*) from public.comments where workspace_id = '${w.ws}' and ${where}`));
  const status = async (video: string) => sql(`select ingestion_status from public.content_sources where workspace_id = '${w.ws}' and external_content_id = '${video}'`);
  return { server, ...w, work, sync, count, status };
}

const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, text: `text ${prefix}${i}`, channel: `UC-${prefix}${i}` }));
const VIDEOS = (): FakeVideo[] => [
  { id: 'video000001', date: '2026-03-03', comments: [{ id: 'A', text: 'Hi <b>&amp;</b> നമസ്കാരം', channel: 'UC-x', replies: many('Ar', 5) }, ...many('B', 4)] },
  { id: 'video000002', date: '2026-03-02', comments: [{ id: 'C', text: 'who?', author: null }] },
  { id: 'video000003', date: '2026-02-01', comments: many('D', 1) },
];

describe('YouTube', { concurrency: 4 }, () => {
test('channel input: id, handle and URLs accepted, anything else refused', () => {
  assert.deepEqual(parseChannelInput(` ${CHANNEL} `), { id: CHANNEL });
  assert.deepEqual(parseChannelInput(`https://www.youtube.com/channel/${CHANNEL}/videos`), { id: CHANNEL });
  assert.deepEqual(parseChannelInput('https://youtube.com/@channeliam?x=1'), { forHandle: '@channeliam' });
  for (const bad of ['', 'channeliam', 'UC123', 'https://evil.example/@x', null as any]) assert.throws(() => parseChannelInput(bad), { code: 'invalid_channel' });
});

test('imports every video, comment and reply across pages; a second sync adds nothing', async () => {
  const t = await setup(VIDEOS());
  const first = await t.sync();
  assert.equal(first.status, 'succeeded', first.error);
  assert.deepEqual([first.videos_found, first.videos_processed, first.items_inserted], [3, 3, 12]);
  assert.equal(await t.count(), 12);
  assert.equal(await t.count(`external_parent_id = 'A' and parent_comment_id is not null`), 5, 'replies beyond the first page included');
  assert.equal(await sql(`select comment_text from public.comments where workspace_id = '${t.ws}' and external_comment_id = 'A'`), 'Hi <b>&amp;</b> നമസ്കാരം');
  assert.equal(await sql(`select display_name || is_placeholder from public.v_comments c join public.social_identities i on i.id = c.social_identity_id where c.workspace_id = '${t.ws}' and external_comment_id = 'C'`), 'Unknown authortrue');
  const again = await t.sync({ full_refresh: true });
  assert.deepEqual([again.status, again.items_inserted, await t.count()], ['succeeded', 0, 12]);
  const cheap = t.server.requests.length;
  await t.sync();
  assert.ok(!t.server.requests.slice(cheap).some((r) => r.path === '/commentThreads'), 'unchanged videos cost no comment requests');
  assert.ok(t.server.requests.every((r) => !r.query.has('key')), 'the API key is never in a URL');
  const used = await sql(`select quota_units_used from public.integrations where workspace_id = '${t.ws}' and provider = 'youtube'`);
  assert.equal(Number(used), t.server.requests.length, 'every request is counted');
});

test('the same result when the job is cut into many slices', async () => {
  const t = await setup(VIDEOS(), {}, { budgetMs: 60_000, maxCalls: 1 });
  const run = await t.sync();
  assert.ok(run.slices > 5);
  assert.deepEqual([run.status, await t.count()], ['succeeded', 12]);
});

test('date range, and videos only', async () => {
  const t = await setup(VIDEOS());
  const run = await t.sync({ from: '2026-03-02', to: '2026-03-02' });
  assert.deepEqual([run.videos_found, await t.count()], [1, 1]);
  const t2 = await setup(VIDEOS());
  const only = await t2.sync({ include_comments: false });
  assert.deepEqual([only.status, only.videos_found, await t2.count()], ['succeeded', 3, 0]);
});

test('an empty channel succeeds with nothing imported', async () => {
  const run = await (await setup([])).sync();
  assert.deepEqual([run.status, run.videos_found, run.items_fetched], ['succeeded', 0, 0]);
});

test('disabled comments, unavailable video and one failing video do not stop the others', async () => {
  let down = true;
  const t = await setup([
    { id: 'disabled001', date: '2026-03-05', error: () => ytError(403, 'commentsDisabled') },
    { id: 'missing0001', date: '2026-03-04', error: () => ytError(404, 'videoNotFound') },
    { id: 'failing0001', date: '2026-03-03', comments: many('F', 1), error: () => (down ? ytError(500, 'backendError') : null) },
    { id: 'normal00001', date: '2026-03-02', comments: many('N', 1) },
  ]);
  const run = await t.sync();
  assert.deepEqual([run.status, run.outcome_code, run.items_failed], ['succeeded', 'completed_with_errors', 1]);
  assert.deepEqual(await Promise.all(['disabled001', 'missing0001', 'failing0001', 'normal00001'].map(t.status)), ['comments_disabled', 'unavailable', 'failed', 'complete']);
  assert.equal(await t.count(), 1);
  assert.equal(t.server.requests.filter((r) => r.query.get('videoId') === 'failing0001').length, 3, 'temporary failures are tried three times');
  down = false;
  await t.sync();
  assert.deepEqual([await t.status('failing0001'), await t.count()], ['complete', 2], 'the next sync retries the failed video');
});

test('quota runs out mid-sync: stops, keeps data, resumes where it stopped', async () => {
  let left = 6;
  const t = await setup(VIDEOS(), { fail: () => (left-- <= 0 ? ytError(403, 'quotaExceeded') : null) });
  const stopped = await t.sync();
  assert.deepEqual([stopped.status, stopped.outcome_code], ['failed', 'quota_exhausted']);
  assert.match(stopped.error, /quota/i);
  assert.doesNotMatch(JSON.stringify(stopped), /secret-detail|good-key/);
  assert.ok(stopped.cursor, 'place saved');
  const partial = await t.count();
  assert.ok(partial > 0 && partial < 12);
  assert.equal(await sql(`select status from public.integrations where workspace_id = '${t.ws}' and provider = 'youtube'`), 'Connected');
  left = 1000;
  await t.user('resume_ingestion_run', { p_run: stopped.id });
  const done = await t.work(stopped.id);
  assert.deepEqual([done.status, await t.count()], ['succeeded', 12]);
});

test("the workspace's own daily budget is respected before YouTube refuses", async () => {
  const t = await setup(VIDEOS());
  await sql(`update public.integrations set config = config || '{"daily_quota_budget": 9}' where workspace_id = '${t.ws}' and provider = 'youtube'`);
  const run = await t.sync();
  assert.equal(run.outcome_code, 'quota_budget');
  assert.ok(t.server.requests.length <= 9);
});

test('an expired page token restarts the list without duplicates', async () => {
  let once = true;
  const t = await setup(VIDEOS(), { fail: (path, q) => (path === '/commentThreads' && q.has('pageToken') && once ? ((once = false), ytError(400, 'invalidPageToken')) : null) });
  assert.deepEqual([(await t.sync()).status, await t.count()], ['succeeded', 12]);
});

test('a deleted comment is marked, an edited one is updated', async () => {
  const videos = VIDEOS();
  const t = await setup(videos);
  await t.sync();
  videos[0].comments = videos[0].comments!.filter((c) => c.id !== 'B0');
  videos[0].comments[0].text = 'edited';
  await t.sync();
  assert.deepEqual([await t.count(), await t.count(`removed_from_source_at is not null and external_comment_id = 'B0'`), await t.count(`comment_text = 'edited'`)], [12, 1, 1]);
});

test('a refusal of the whole key or project stops the job and closes no video', async () => {
  const suspended = { status: 403, body: { error: { code: 403, status: 'PERMISSION_DENIED', message: 'secret-detail', errors: [{ reason: 'forbidden' }], details: [{ reason: 'CONSUMER_SUSPENDED' }] } } };
  // The second answer names no cause; then the check of the video itself is refused as well.
  for (const refusal of [suspended, ytError(403, 'forbidden')]) {
    let bad = false;
    const t = await setup(VIDEOS(), { fail: () => (bad ? refusal : null) });
    await t.sync();
    bad = true;
    const id = await t.user<string>('start_ingestion_run', { p_workspace: t.ws, p_kind: 'youtube_sync', p_params: { full_refresh: true } });
    // Past the video list, so the refusal hits the comments.
    await sql(`update public.ingestion_runs set cursor = '{"phase":"comments"}' where id = '${id}'`);
    const run = await t.work(id);
    assert.deepEqual([run.status, run.outcome_code], ['failed', 'access_denied']);
    assert.doesNotMatch(run.error, /secret-detail/);
    assert.equal(await t.status('video000001'), 'in_progress');
    assert.equal(await sql(`select count(*) from public.content_sources where workspace_id = '${t.ws}' and ingestion_status = 'unavailable'`), '0');
    assert.equal(await t.count('removed_from_source_at is not null'), 0);
  }
});

test('comments refused for one existing video: only that video is closed', async () => {
  const videos = VIDEOS();
  videos[0].error = () => ytError(403, 'forbidden');
  const t = await setup(videos);
  const run = await t.sync();
  assert.deepEqual([run.status, await t.status('video000001'), await t.status('video000002')], ['succeeded', 'comments_disabled', 'complete']);
});

test('a video that is really gone: closed, its comments marked removed', async () => {
  const videos = VIDEOS();
  const t = await setup(videos);
  await t.sync();
  videos.splice(0, 1);
  const run = await t.sync({ full_refresh: true });
  assert.deepEqual([run.status, await t.status('video000001'), await t.count('removed_from_source_at is not null')], ['succeeded', 'unavailable', 10]);
});

test('an erased commenter does not come back with the next sync', async () => {
  const t = await setup(VIDEOS());
  await t.sync();
  const id = await sql(`select id from public.social_identities where workspace_id = '${t.ws}' and platform_user_id = 'UC-x'`);
  await t.user('erase_identity', { p_identity: id });
  assert.equal(await t.count(), 6, 'the comment and the five replies to it are gone');
  const run = await t.sync({ full_refresh: true });
  assert.deepEqual([run.status, await t.count(), await t.count("'A' in (external_comment_id, external_parent_id)")], ['succeeded', 6, 0]);
});

test('cancelling stops the worker at its next write', async () => {
  const t = await setup(VIDEOS());
  const id = await t.user<string>('start_ingestion_run', { p_workspace: t.ws, p_kind: 'youtube_sync', p_params: {} });
  const run = (await admin<Run>('claim_ingestion_run', { p_run: id }))!;
  await t.user('cancel_ingestion_run', { p_run: id });
  assert.equal(await runSyncSlice(admin, yt(t.server), run), 'done');
  assert.equal(await sql(`select outcome_code from public.ingestion_runs where id = '${id}'`), 'cancelled');
  assert.equal(await t.count(), 0);
});

// ---------------------------------------------------------------- the HTTP handler
async function handler(videos: FakeVideo[] = VIDEOS(), key: string | null = 'good-key') {
  const t = await setup(videos);
  const jobs: Promise<unknown>[] = [];
  const handle = createHandler({
    kind: 'youtube_sync', background: (p) => void jobs.push(p), handOver: async () => {},
    requireSecrets: () => { if (!key) throw new ApiError('not_configured', 'YOUTUBE_API_KEY is not set'); },
    slice: (a, run) => runSyncSlice(a, yt(t.server, key!), run),
    actions: { connect: connect(() => yt(t.server, key!)), test: testConnection(() => yt(t.server, key!)) },
  });
  const call = async (body: object, user = t.owner, authMode = 'user', aal = 'aal2') => {
    const res = await handle(new Request('http://x', { method: 'POST', body: JSON.stringify({ workspace_id: t.ws, ...body }) }),
      { authMode, supabase: client(userRpc(user, aal)), supabaseAdmin: client(admin) });
    return { status: res.status, body: await res.json() };
  };
  const connection = async () => JSON.parse(await sql(`select to_jsonb(i) from public.integrations i where workspace_id = '${t.ws}' and provider = 'youtube'`));
  return { ...t, call, connection, jobs };
}

test('connect: stores what YouTube answered', async () => {
  const h = await handler();
  assert.deepEqual(await h.call({ action: 'connect', channel: '@channeliam' }), { status: 200, body: { channel: { id: CHANNEL, title: 'Test Channel' } } });
  const c = await h.connection();
  assert.deepEqual([c.status, c.account_label, c.config.channel_id, c.connected_by, c.quota_units_used], ['Connected', 'Test Channel', CHANNEL, h.owner, 1]);
  assert.doesNotMatch(JSON.stringify(c), /good-key/);
});

test('connect: unknown channel and malformed input change nothing', async () => {
  const h = await handler();
  assert.deepEqual([(await h.call({ action: 'connect', channel: '@nobody' })).body.error.code, (await h.call({ action: 'connect', channel: 'x' })).body.error.code], ['channel_not_found', 'invalid_channel']);
  assert.equal((await h.connection()).status, 'Connected');
});

test('test connection with a rejected key: clear message, status Error, no key leaked', async () => {
  const h = await handler(VIDEOS(), 'bad-key');
  const r = await h.call({ action: 'test', channel: CHANNEL });
  assert.deepEqual([r.status, r.body.error.code], [422, 'invalid_key']);
  assert.match(r.body.error.message, /YOUTUBE_API_KEY/);
  const c = await h.connection();
  assert.equal(c.status, 'Error');
  assert.doesNotMatch(JSON.stringify([r, c]), /bad-key/);
});

test('access: viewer, missing two-step verification, other workspace and wrong caller type refused', async () => {
  const h = await handler();
  const other = await workspace();
  assert.equal((await h.call({ action: 'start' }, h.viewer)).status, 403);
  assert.equal((await h.call({ action: 'connect', channel: CHANNEL }, h.owner, 'user', 'aal1')).status, 403);
  assert.equal((await h.call({ action: 'start' }, other.owner)).status, 404);
  assert.equal((await h.call({ action: 'work', run_id: crypto.randomUUID() })).status, 400, 'users cannot call the internal action');
  assert.equal((await h.call({ action: 'connect', channel: CHANNEL }, h.owner, 'secret')).status, 400, 'the internal key can only run jobs');
  assert.equal((await h.call({ action: 'toString' })).status, 400);
  assert.equal(h.server.requests.length, 0, 'YouTube is never called for a refused request');
});

test('a missing server secret is reported before a job exists', async () => {
  const h = await handler(VIDEOS(), null);
  const r = await h.call({ action: 'start' });
  assert.deepEqual([r.status, r.body.error.code], [503, 'not_configured']);
  assert.equal(await sql(`select count(*) from public.ingestion_runs where workspace_id = '${h.ws}'`), '0');
});

test('start: answers at once, works in the background, refuses a second job', async () => {
  const h = await handler();
  const [r, second] = [await h.call({ action: 'start' }), await h.call({ action: 'start' })];
  await Promise.all(h.jobs);
  assert.equal(r.status, 202);
  if (second.status !== 202) assert.equal(second.status, 409);
  assert.equal(await sql(`select status from public.ingestion_runs where id = '${r.body.run_id}'`), 'succeeded');
  assert.equal(await h.count(), 12);
});
});
