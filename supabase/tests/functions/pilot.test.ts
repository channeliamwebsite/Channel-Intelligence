/** The restricted first import (migration 0018), end to end against a fake YouTube. */
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { createHandler } from '../../functions/_shared/handler.ts';
import { runSyncSlice } from '../../functions/_shared/sync.ts';
import { connect, test as testConnection } from '../../functions/_shared/youtube-actions.ts';
import { YouTubeClient } from '../../functions/_shared/youtube.ts';
import { admin, CHANNEL, client, fakeYouTube, sql, userRpc, workspace, ytError, type FakeServer, type FakeVideo } from './support.ts';

const servers: FakeServer[] = [];
after(() => servers.forEach((s) => s.close()));
const many = (p: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, text: `t${i}`, author: `@name${i}`, channel: `UC-${p}${i}` }));
const VIDEOS = (): FakeVideo[] => [
  { id: 'wanted00001', date: '2026-03-10', comments: [{ id: 'T', text: 'thread', author: '@name', channel: 'UC-t', replies: many('Tr', 4) }, ...many('W', 7)] },
  { id: 'sameday0001', date: '2026-03-10', comments: many('S', 5) },
  { id: 'otherday001', date: '2026-02-01', comments: many('O', 4) },
];
const DAY = { from: '2026-03-10', to: '2026-03-10' };
const ONE = { ...DAY, video_ids: ['wanted00001'], include_comments: true, max_comments: 100 };

async function setup(videos = VIDEOS(), opts: Parameters<typeof fakeYouTube>[1] = {}) {
  const server = await fakeYouTube(videos, { pageSize: 5, ...opts });
  servers.push(server);
  const yt = () => new YouTubeClient('good-key', { baseUrl: server.url, wait: async () => {} });
  const w = await workspace(true);
  const jobs: Promise<unknown>[] = [];
  const handle = createHandler({
    kind: 'youtube_sync', background: (p) => void jobs.push(p), requireSecrets: () => {},
    handOver: async () => assert.fail('a pilot import fits in one slice'),
    slice: (a, run) => runSyncSlice(a, yt(), run), actions: { connect: connect(yt), test: testConnection(yt) },
  });
  const call = async (body: Record<string, unknown>, user = w.owner, aal = 'aal2') => {
    const r = await handle(new Request('http://x', { method: 'POST', body: JSON.stringify({ workspace_id: w.ws, ...body }) }),
      { authMode: 'user', supabase: client(userRpc(user, aal)), supabaseAdmin: client(admin) });
    await Promise.all(jobs);
    return { status: r.status, body: await r.json() };
  };
  assert.equal((await call({ action: 'connect', channel: CHANNEL })).status, 200);
  const count = async (table: string, where = 'true') => Number(await sql(`select count(*) from public.${table} where workspace_id = '${w.ws}' and (${where})`));
  const start = async (params: Record<string, unknown>) => {
    const r = await call({ action: 'start', params });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    return JSON.parse(await sql(`select to_jsonb(r) from public.ingestion_runs r where id = '${r.body.run_id}'`));
  };
  const videosStored = () => sql(`select coalesce(string_agg(external_content_id || ':' || ingestion_status, ',' order by external_content_id), '') from public.content_sources where workspace_id = '${w.ws}'`);
  return { ...w, server, call, start, count, videosStored };
}

describe('YouTube pilot', { concurrency: 4 }, () => {
test('only the chosen video is requested and stored, even beside another one of the same day', async () => {
  const t = await setup();
  const run = await t.start(ONE);
  assert.deepEqual([run.status, run.outcome_code, await t.videosStored(), await t.count('comments')], ['succeeded', 'completed', 'wanted00001:complete', 12]);
  assert.ok(!t.server.requests.some((r) => r.path === '/playlistItems'), 'the video list of the channel is never read');
  assert.ok(t.server.requests.every((r) => !/sameday|otherday/.test(r.query.toString())), 'no other video is asked for');
});

test('without comments, only video details are stored', async () => {
  const t = await setup();
  await t.start({ ...DAY, video_ids: ['wanted00001'] });
  assert.deepEqual([await t.videosStored(), await t.count('comments'), await t.count('social_identities')], ['wanted00001:not_synced', 0, 0]);
});

test('a video outside the dates, of another channel or unknown stops the job before anything is stored', async () => {
  const t = await setup();
  const late = await t.start({ ...ONE, video_ids: ['otherday001', 'wanted00001'] });
  assert.deepEqual([late.status, late.outcome_code], ['failed', 'video_not_allowed']);
  assert.match(late.error, /otherday001 was published on 2026-02-01 \(UTC\), outside the chosen dates\. Nothing was imported/);
  assert.match((await t.start({ ...ONE, video_ids: ['missing0001'] })).error, /was not found/);
  await sql(`update public.integrations set config = config || '{"channel_id":"UCbbbbbbbbbbbbbbbbbbbbbb"}' where workspace_id = '${t.ws}' and provider = 'youtube'`);
  assert.match((await t.start(ONE)).error, /does not belong to the connected channel/);
  assert.deepEqual([await t.videosStored(), await t.count('comments')], ['', 0]);
});

test('the comment limit is exact, replies included, and ends the job', async () => {
  await Promise.all([1, 3, 5, 7].map(async (max) => {
    const t = await setup();
    const run = await t.start({ ...ONE, max_comments: max });
    assert.deepEqual([run.status, run.outcome_code, run.items_inserted, await t.count('comments'), await t.videosStored()],
      ['succeeded', 'comment_limit', max, max, 'wanted00001:limited'], `limit ${max}`);
    assert.equal(await t.count('comments', 'removed_from_source_at is not null'), 0);
  }));
});

test('the limit is shared by both videos', async () => {
  const t = await setup();
  await t.start({ ...ONE, video_ids: ['wanted00001', 'sameday0001'], max_comments: 14 });
  assert.equal(await t.count('comments'), 14);
});

test('a limit equal to the number of comments counts as read completely', async () => {
  const t = await setup([{ id: 'wanted00001', date: '2026-03-10', comments: many('W', 5) }]);
  await t.start({ ...ONE, max_comments: 5 });
  assert.deepEqual([await t.count('comments'), await t.videosStored()], [5, 'wanted00001:complete']);
});

test('a second import adds no duplicates', async () => {
  const t = await setup();
  await t.start({ ...ONE, max_comments: 5 });
  const again = await t.start({ ...ONE, max_comments: 5 });
  assert.deepEqual([again.items_inserted, await t.count('comments')], [0, 5]);
});

test('no AI job, profile, lead or research, and nothing that names a commenter', async () => {
  const t = await setup();
  await t.start(ONE);
  for (const table of ['ai_analyses', 'person_profiles', 'qualified_leads', 'research_jobs']) assert.equal(await t.count(table), 0, table);
  assert.equal(await t.count('ingestion_runs', "kind <> 'youtube_sync'"), 0);
  assert.equal(await t.count('social_identities', "platform_user_id not like 'hashed:%' or public_profile_url is not null or avatar_url is not null"), 0);
  assert.equal(await sql(`select count(*) from public.social_identities i where workspace_id = '${t.ws}' and i::text ~ '@name|UC-'`), '0');
});

test('refused requests create no job and call nothing', async () => {
  const t = await setup();
  await sql(`update public.workspace_members set role = 'analyst' where workspace_id = '${t.ws}' and user_id = '${t.viewer}'`);
  const before = t.server.requests.length;
  assert.equal((await t.call({ action: 'start', params: ONE }, t.viewer)).status, 403, 'analyst');
  assert.equal((await t.call({ action: 'start', params: ONE }, t.owner, 'aal1')).status, 403, 'owner without two-step verification');
  assert.equal((await t.call({ action: 'start' })).status, 400, 'the request the current website sends');
  assert.equal((await t.call({ action: 'start', params: { ...ONE, max_comments: 101 } })).status, 400);
  assert.deepEqual([await t.count('ingestion_runs'), t.server.requests.length], [0, before]);
});

test('a stopped import waits for the owner, then keeps its limit', async () => {
  let down = true;
  const t = await setup(VIDEOS(), { fail: (path, q) => (down && path === '/commentThreads' && q.has('pageToken') ? ytError(403, 'quotaExceeded') : null) });
  await sql(`update public.workspace_members set role = 'analyst' where workspace_id = '${t.ws}' and user_id = '${t.viewer}'`);
  const run = await t.start({ ...ONE, max_comments: 10 });
  assert.equal(run.status, 'failed');
  const stored = await t.count('comments');
  assert.ok(stored > 0 && stored < 10);
  down = false;
  assert.equal((await t.call({ action: 'resume', run_id: run.id }, t.viewer)).status, 403);
  assert.equal(await t.count('comments'), stored);
  assert.equal((await t.call({ action: 'resume', run_id: run.id })).status, 202);
  assert.equal(await t.count('comments'), 10);
});

test('a connection test renews the channel details', async () => {
  const t = await setup();
  await sql(`update public.integrations set account_label = null, channel_synced_at = null where workspace_id = '${t.ws}' and provider = 'youtube'`);
  await t.call({ action: 'test', channel: CHANNEL });
  assert.equal(await t.count('integrations', "provider = 'youtube' and account_label = 'Test Channel' and channel_synced_at is not null"), 1);
});

test('erased comments and expired data leave no YouTube ID behind', async () => {
  // As on YouTube: the ID of a reply starts with the ID of its comment.
  const videos: FakeVideo[] = [{ id: 'wanted00009', date: '2026-03-10', comments: [
    { id: 'UgErase', text: 'a', author: '@a', channel: 'UC-a', replies: [1, 2, 3].map((n) => ({ id: `UgErase.r${n}`, text: 'r', author: `@r${n}`, channel: `UC-r${n}` })) },
    { id: 'UgKeep', text: 'b', author: '@b', channel: 'UC-b' }] }];
  const t = await setup(videos);
  const params = { video_ids: ['wanted00009'], from: '2026-03-10', to: '2026-03-10', include_comments: true, max_comments: 50 };
  const find = async (re: string) => Number(await sql(['content_sources', 'comments', 'ingestion_runs', 'integrations', 'social_identities']
    .map((n) => `(select count(*) from public.${n} x where workspace_id = '${t.ws}' and x::text ~ '${re}')`)
    .concat(`(select count(*) from audit.audit_log x where workspace_id = '${t.ws}' and x::text ~ '${re}')`).join(' + ').replace(/^/, 'select ')));
  await t.start(params);
  assert.equal(await t.count('comments'), 5);
  const id = await sql(`select social_identity_id from public.comments where workspace_id = '${t.ws}' and external_comment_id = 'UgErase'`);
  await userRpc(t.owner)('erase_identity', { p_identity: id });
  assert.deepEqual([await t.count('comments'), await find('UgErase')], [1, 0]);
  await sql(`update public.content_sources set ingestion_status = 'not_synced' where workspace_id = '${t.ws}'`);
  await t.start(params);
  assert.deepEqual([await t.count('comments'), await find('UgErase')], [1, 0], 'not after another import either');
  for (const [table, set] of [['comments', 'last_seen_at'], ['social_identities', 'created_at'], ['content_sources', 'metadata_synced_at'], ['ingestion_runs', 'finished_at'], ['integrations', 'channel_synced_at']]) {
    await sql(`update public.${table} set ${set} = now() - interval '29 days' where workspace_id = '${t.ws}'`);
  }
  await sql('select private.purge_expired_youtube_data()');
  assert.equal(await find(`wanted00009|UgKeep|${CHANNEL}`), 0);
});
});
