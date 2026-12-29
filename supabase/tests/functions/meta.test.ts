/**
 * Facebook and Instagram, end to end against a fake Meta server and the real database functions.
 * Nothing here contacts Meta. All tokens and people are made up.
 */
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { createHandler } from '../../functions/_shared/handler.ts';
import type { Rpc } from '../../functions/_shared/jobs.ts';
import { metaActions, metaGate } from '../../functions/_shared/meta-actions.ts';
import { runMetaSlice } from '../../functions/_shared/meta-sync.ts';
import { handleWebhook, readEvents, readSignedRequest } from '../../functions/_shared/meta-webhook.ts';
import { hex, hmac, MetaClient, sha256, time, type MetaApp, type Provider } from '../../functions/_shared/meta.ts';
import { admin, client, fakeMeta, META_APP, metaError, sql, userRpc, workspace, type FakeServer, type MetaPost as P } from './support.ts';

const servers: FakeServer[] = [];
after(() => servers.forEach((s) => s.close()));
const APP: MetaApp = META_APP;
let next = 0;
/** Different numbers for every test, because webhooks search the whole database. */
const number = () => `${Date.now()}${String(++next).padStart(3, '0')}`;

const SCOPES: Record<Provider, string[]> = {
  facebook: ['pages_show_list', 'pages_read_engagement', 'pages_read_user_content'],
  instagram: ['instagram_basic', 'instagram_manage_comments', 'pages_show_list', 'pages_read_engagement'],
};
const MARCH = { from: '2026-03-01', to: '2026-03-31' };
const ALL = { ...MARCH, max_posts: 2, include_comments: true, max_comments: 100 };

async function setup(provider: Provider, make: (n: string) => P[], opts: Partial<Parameters<typeof fakeMeta>[0]> & { appChange?: Partial<MetaApp>; connect?: boolean; on?: boolean; open?: boolean } = {}) {
  const n = number();
  const [page, ig] = [`1${n}`, `2${n}`];
  const app = { ...APP, ...opts.appChange };
  const server = await fakeMeta({ page, ig, posts: make(page), scopes: [...SCOPES[provider], ...(app.webhooks ? ['pages_manage_metadata'] : [])], ...opts });
  servers.push(server);
  const waits: number[] = [];
  const meta = () => new MetaClient(app, { baseUrl: server.url, wait: async (ms) => void waits.push(ms) });
  const w = await workspace(true);
  if (opts.on !== false) await sql(`update public.integrations set collection_enabled = true${opts.open ? ', pilot_mode = false' : ''} where workspace_id = '${w.ws}' and provider = '${provider}'`);
  const jobs: Promise<unknown>[] = [];
  const limits = { budgetMs: 60_000, maxCalls: 40 };
  const handle = createHandler({
    kind: `${provider}_sync`, gate: metaGate(provider), requireSecrets: () => {}, background: (p) => void jobs.push(p),
    actions: metaActions(provider, () => app, meta), slice: (a, run) => runMetaSlice(a, meta(), provider, run, limits),
    handOver: async (runId) => { await handle(new Request('http://x', { method: 'POST', body: JSON.stringify({ action: 'work', run_id: runId }) }), { authMode: 'secret', supabase: client(admin), supabaseAdmin: client(admin) }); },
  });
  const call = async (body: Record<string, unknown>, user = w.owner, aal = 'aal2') => {
    const r = await handle(new Request('http://x', { method: 'POST', body: JSON.stringify({ workspace_id: w.ws, ...body }) }), { authMode: 'user', supabase: client(userRpc(user, aal)), supabaseAdmin: client(admin) });
    while (jobs.length > 0) await jobs.shift();
    return { status: r.status, body: await r.json() };
  };
  const signIn = async () => {
    const begun = await call({ action: 'begin' });
    assert.equal(begun.status, 200, JSON.stringify(begun.body));
    const url = new URL(begun.body.url);
    return { url, state: url.searchParams.get('state')! };
  };
  const connect = async () => {
    const { state } = await signIn();
    const done = await call({ action: 'complete', code: 'good-code', state });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const chosen = await call({ action: 'select', page_id: page });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
    return { done, chosen };
  };
  if (opts.connect !== false) await connect();
  const run = async (id: string) => JSON.parse(await sql(`select to_jsonb(r) from public.ingestion_runs r where id = '${id}'`));
  const start = async (params: Record<string, unknown>) => {
    const r = await call({ action: 'start', params });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    return run(r.body.run_id);
  };
  const value = (q: string) => sql(q.replaceAll('$ws', `'${w.ws}'`));
  const ids = async () => (await value(`select coalesce(string_agg(external_comment_id, ',' order by external_comment_id), '') from public.comments where workspace_id = $ws`)).replaceAll(page, '');
  const state = async () => JSON.parse(await value(`select to_jsonb(i) from public.integrations i where workspace_id = $ws and provider = '${provider}'`));
  return { ...w, page, ig, server, call, signIn, connect, start, run, value, ids, state, waits, limits, meta };
}
/** Three comments with replies on one post, one on another, and one outside March. */
const POSTS = (page: string): P[] => [
  { id: `${page}_3`, date: '2026-04-02', comments: [{ id: `${page}31` }] },
  { id: `${page}_1`, date: '2026-03-10', comments: [{ id: `${page}11`, from: '555', replies: [{ id: `${page}12` }, { id: `${page}13`, from: '555' }, { id: `${page}14` }] }, { id: `${page}15`, from: null }, { id: `${page}16` }] },
  { id: `${page}_2`, date: '2026-03-08', comments: [{ id: `${page}21`, from: '555' }] },
  { id: `${page}_0`, date: '2026-02-01', comments: [{ id: `${page}01` }] },
];
const IG = (page: string) => POSTS(page).map((p) => ({ ...p, id: p.id.replace('_', '') }));
const NONE = () => [];

describe('Meta', { concurrency: 5 }, () => {
// ------------------------------------------------------------------ sign-in
test('the sign-in address asks for exactly the documented permissions and holds no secret', async () => {
  const f = await setup('facebook', NONE, { connect: false });
  const { url, state } = await f.signIn();
  assert.equal(url.origin + url.pathname, 'https://www.facebook.com/v27.0/dialog/oauth');
  assert.deepEqual([url.searchParams.get('scope'), url.searchParams.get('redirect_uri'), url.searchParams.get('response_type'), url.searchParams.get('client_id')], [SCOPES.facebook.join(','), APP.redirectUrl, 'code', APP.id]);
  assert.match(state, /^facebook\.[A-Za-z0-9_-]{43}$/);
  assert.ok(!url.toString().includes(APP.secret));
  assert.equal(await f.value(`select state_hash from private.meta_logins where workspace_id = $ws`), await sha256(state), 'only a hash of the state is stored');
  const i = await setup('instagram', NONE, { connect: false, appChange: { configId: '99', webhooks: true } });
  const q = (await i.signIn()).url.searchParams;
  assert.deepEqual([q.get('config_id'), q.get('scope')], ['99', null], 'a Login for Business configuration replaces the list');
});

test('a wrong, foreign or used state is refused before the code is sent to Meta', async () => {
  const t = await setup('facebook', NONE, { connect: false });
  const { state } = await t.signIn();
  for (const bad of ['facebook.guess', state + 'x', '']) assert.equal((await t.call({ action: 'complete', code: 'good-code', state: bad })).status, 400);
  assert.notEqual((await t.call({ action: 'complete', code: 'good-code', state }, t.viewer)).status, 200, 'another member cannot finish it');
  assert.equal(t.server.requests.length, 0, 'Meta was not asked');
  assert.equal((await t.call({ action: 'complete', code: 'good-code', state })).status, 200);
  assert.equal((await t.call({ action: 'complete', code: 'good-code', state })).status, 400, 'works once');
});

test('only the owner with two-step verification can connect, and nobody without a session', async () => {
  const t = await setup('facebook', NONE, { connect: false });
  assert.equal((await t.call({ action: 'begin' }, t.viewer)).status, 403);
  assert.equal((await t.call({ action: 'begin' }, t.owner, 'aal1')).status, 403);
  const other = await workspace();
  assert.equal((await t.call({ action: 'begin', workspace_id: other.ws })).status, 404);
  assert.equal((await t.call({ action: 'work', run_id: other.ws })).status, 400, 'the internal action is closed to members');
});

test('a bad code, missing permissions and a token of another app are explained', async () => {
  const t = await setup('facebook', NONE, { connect: false });
  const bad = await t.call({ action: 'complete', code: 'used', state: (await t.signIn()).state });
  assert.equal(bad.body.error.code, 'login_failed');
  assert.ok(!JSON.stringify(bad.body).includes('secret-detail'), 'the text of Meta is not passed on');
  const less = await setup('facebook', NONE, { connect: false, scopes: ['pages_show_list'] });
  const missing = await less.call({ action: 'complete', code: 'good-code', state: (await less.signIn()).state });
  assert.equal(missing.body.error.code, 'permission_missing');
  assert.match(missing.body.error.message, /pages_read_engagement, pages_read_user_content/);
  const foreign = await setup('facebook', NONE, { connect: false, app: '666' });
  assert.equal((await foreign.call({ action: 'complete', code: 'good-code', state: (await foreign.signIn()).state })).body.error.code, 'login_failed');
});

test('Page selection: lists Pages, refuses ones without the right to moderate, keeps the token on the server', async () => {
  const t = await setup('facebook', NONE, { connect: false });
  const { done, chosen } = await t.connect();
  assert.deepEqual(done.body.pages, [{ id: t.page, name: 'Brand Page', instagram: null, obstacle: null }, { id: '1', name: 'Only ads', instagram: null, obstacle: 'You need the right to moderate this Page.' }]);
  assert.ok(!/LONG|SHORT|PAGE-TOKEN|OTHER/.test(JSON.stringify([done.body, chosen.body, await t.state()])), 'no token in any answer or in the settings');
  assert.deepEqual([(await t.state()).status, (await t.state()).account_label], ['Connected', 'Brand Page']);
  assert.equal(await t.value(`select string_agg(s.secret, ',') from vault.secrets s join private.integration_secrets x on x.vault_secret_id = s.id join public.integrations i on i.id = x.integration_id where i.workspace_id = $ws`), 'PAGE-TOKEN');
  assert.equal((await t.call({ action: 'select', page_id: t.page })).status, 409, 'the sign-in is used up');
  await t.call({ action: 'complete', code: 'good-code', state: (await t.signIn()).state });
  assert.equal((await t.call({ action: 'select', page_id: '1' })).body.error.code, 'page_not_usable');
  assert.equal((await t.call({ action: 'select', page_id: '31337' })).body.error.code, 'no_pages', 'a Page outside the list');
  assert.equal((await t.state()).status, 'Connected', 'a failed choice leaves the old connection');
});

test('Instagram: needs a professional account on the Page, and the link is checked again by the test', async () => {
  const none = await setup('instagram', NONE, { connect: false, linked: null });
  const r = await none.call({ action: 'complete', code: 'good-code', state: (await none.signIn()).state });
  assert.equal(r.body.pages[0].obstacle, 'No Instagram professional account is linked to this Page.');
  assert.equal((await none.call({ action: 'select', page_id: none.page })).body.error.code, 'page_not_usable');
  let linked: string | undefined;
  const t = await setup('instagram', NONE, { get linked() { return linked; } } as any);
  assert.equal((await t.state()).account_label, '@brand_ig');
  assert.equal((await t.call({ action: 'test' })).body.account.title, '@brand_ig');
});

test('requests carry the token in a header with a proof, never in the address', async () => {
  const t = await setup('facebook', POSTS);
  await t.start(ALL);
  const proof = hex(await hmac(APP.secret, 'PAGE-TOKEN'));
  const reads = t.server.requests.filter((r) => r.path.endsWith('/feed') || r.path.endsWith('/comments'));
  assert.ok(reads.length > 3 && reads.every((r) => r.query.get('appsecret_proof') === proof && r.headers.authorization === 'Bearer PAGE-TOKEN' && !r.query.has('access_token')));
  assert.ok(t.server.requests.every((r) => !/PAGE-TOKEN/.test(r.query.toString())));
  assert.ok(reads.filter((r) => r.path.endsWith('/comments')).every((r) => !/name|picture|link/.test(r.query.get('fields')!)), 'names, pictures and links are not requested');
});

// ------------------------------------------------------------------ imports
test('Facebook: posts, comments and replies over several pages, without duplicates', async () => {
  const t = await setup('facebook', POSTS);
  const run = await t.start(ALL);
  assert.deepEqual([run.status, run.outcome_code, run.videos_found, run.items_inserted], ['succeeded', 'completed', 2, 7], run.error);
  assert.equal(await t.ids(), '11,12,13,14,15,16,21', 'nothing outside March');
  assert.equal(await t.value(`select string_agg(r.external_comment_id, ',' order by r.external_comment_id) from public.comments r join public.comments p on p.id = r.parent_comment_id where r.workspace_id = $ws and p.external_comment_id like '%11'`).then((s) => s.replaceAll(t.page, '')), '12,13,14');
  assert.equal(await t.value(`select count(*) from public.social_identities where workspace_id = $ws`), '5', 'one code for the three comments of one account');
  assert.equal(await t.value(`select count(*) from public.social_identities i where workspace_id = $ws and (to_jsonb(i)::text ~ 'Real|555"' or avatar_url is not null or public_profile_url is not null)`), '0');
  const again = await t.start({ ...ALL, max_posts: 2 });
  assert.deepEqual([again.status, again.items_inserted, await t.ids()], ['succeeded', 0, '11,12,13,14,15,16,21'], 'a second import adds nothing');
  const s = await t.state();
  assert.ok(s.last_synced_at && s.quota_units_used > 5);
});

test('Instagram: Reels, comments, and replies beyond the first page', async () => {
  const t = await setup('instagram', IG);
  const run = await t.start(ALL);
  assert.deepEqual([run.status, run.videos_found, await t.ids()], ['succeeded', 2, '11,12,13,14,15,16,21'], run.error);
  assert.equal(await t.value(`select string_agg(distinct source_type::text, ',') from public.content_sources where workspace_id = $ws`), 'Instagram Reel');
  assert.equal(await t.value(`select count(*) from public.content_sources where workspace_id = $ws and like_count is null`), '2', 'a hidden like count is unknown, not 0');
  assert.ok(t.server.requests.some((r) => r.path === `/${t.page}11/replies`), 'the rest of a long thread is read');
});

test('an unchanged post is not read again, a changed one is, and deleted comments are marked', async () => {
  const posts = { list: [] as P[] };
  const t = await setup('facebook', (p) => (posts.list = POSTS(p)), { open: true });
  await t.start({ ...MARCH, include_comments: true });
  const reads = () => t.server.requests.filter((r) => r.path.endsWith('/comments')).length;
  const before = reads();
  await t.start({ ...MARCH, include_comments: true });
  assert.equal(reads(), before, 'nothing changed, no comments requested');
  posts.list[1].comments = [{ id: `${t.page}15` }];
  posts.list[2].comments!.push({ id: `${t.page}22` });
  await t.start({ ...MARCH, include_comments: true });
  assert.equal(await t.value(`select string_agg(external_comment_id, ',' order by external_comment_id) from public.comments where workspace_id = $ws and removed_from_source_at is not null`).then((s) => s.replaceAll(t.page, '')), '11,12,13,14,16');
  await sql('select private.purge_expired_meta_data()');
  assert.equal(await t.ids(), '15,21,22', 'and removed by the nightly job');
});

test('the comment limit is exact and nothing is marked as deleted', async () => {
  const t = await setup('facebook', POSTS);
  const run = await t.start({ ...ALL, max_comments: 3 });
  assert.deepEqual([run.status, run.outcome_code, run.items_inserted], ['succeeded', 'comment_limit', 3]);
  assert.equal(await t.value(`select count(*) from public.comments where workspace_id = $ws and removed_from_source_at is not null`), '0');
});

test('posts of visitors and unpublished posts are not imported', async () => {
  const t = await setup('facebook', (p) => [{ id: `${p}_1`, date: '2026-03-10', from: '999' }, { id: `${p}_2`, date: '2026-03-09' }]);
  assert.equal((await t.start({ ...ALL })).videos_found, 1);
});

test('a job that runs out of time goes on in the next step without losing or repeating anything', async () => {
  const t = await setup('instagram', IG);
  t.limits.maxCalls = 1;
  const run = await t.start(ALL);
  assert.ok(run.slices > 5, `${run.slices} steps`);
  assert.deepEqual([run.status, run.items_inserted, run.items_fetched, await t.ids()], ['succeeded', 7, 7, '11,12,13,14,15,16,21']);
});

test('switched off: no import, and Meta is not asked', async () => {
  const t = await setup('facebook', POSTS, { on: false });
  const before = t.server.requests.length;
  const r = await t.call({ action: 'start', params: ALL });
  assert.deepEqual([r.status, /switched off until the privacy and legal approval/.test(r.body.error.message)], [409, true]);
  assert.equal(t.server.requests.length, before);
});

// ------------------------------------------------------------------ errors
test('an expired token stops the job, shows on the card, and reconnecting repairs it', async () => {
  let valid = true;
  const t = await setup('facebook', POSTS, { valid: () => valid });
  valid = false;
  const run = await t.start(ALL);
  assert.deepEqual([run.status, run.outcome_code, (await t.state()).status], ['failed', 'token_expired', 'Token Expired']);
  assert.ok(!/secret-detail|12345/.test(JSON.stringify([run, await t.state()])), 'the text of Meta is not stored');
  assert.equal((await t.call({ action: 'start', params: ALL })).status, 409);
  assert.equal((await t.call({ action: 'test' })).body.error.code, 'token_expired');
  valid = true;
  await t.connect();
  assert.deepEqual([(await t.state()).status, (await t.state()).last_error], ['Connected', null]);
  assert.equal((await t.start(ALL)).status, 'succeeded');
});

test('request limits: stops early at 80%, stops at the limit, and resumes where it was', async () => {
  let blocked = true;
  const t = await setup('facebook', POSTS, { fail: (path) => (blocked && path.endsWith('/comments') ? metaError(400, 32) : null) });
  const run = await t.start(ALL);
  assert.deepEqual([run.status, run.outcome_code, (await t.state()).status, t.waits.length], ['failed', 'rate_limited', 'Connected', 0], 'a limit is not retried and does not break the connection');
  blocked = false;
  assert.equal((await t.call({ action: 'resume', run_id: run.id })).status, 202);
  assert.deepEqual([(await t.run(run.id)).status, await t.ids()], ['succeeded', '11,12,13,14,15,16,21']);
  const c = new MetaClient(APP, { fetch: (async () => new Response('{"id":"1","name":"x"}', { headers: { 'x-app-usage': '{"call_count":12,"total_time":5,"total_cputime":1}', 'x-business-use-case-usage': '{"1":[{"type":"pages","call_count":85,"total_time":1,"total_cputime":1}]}' } })) as any });
  await c.account('facebook', { page_id: '1' }, 't');
  assert.equal(c.usage, 85);
  const calls: string[] = [];
  const rpc: Rpc = async (name, args: any) => { calls.push(name === 'finish_meta_run' ? `${name}:${args.p_code}` : name); return (name === 'get_meta_connection' ? { token: 't' } : { limit_reached: false }) as any; };
  await runMetaSlice(rpc, c, 'facebook', { id: 'r', lease: 'l', workspace_id: 'w', kind: 'facebook_sync', params: {}, cursor: null, config: { page_id: '1' }, quota_left: 100 } as any);
  assert.deepEqual(calls, ['get_meta_connection', 'finish_meta_run:rate_limited']);
});

test('short outages are retried, long ones reported', async () => {
  let failures = 2;
  const t = await setup('facebook', POSTS, { fail: (path) => (path.endsWith('/feed') && failures-- > 0 ? metaError(500, 2) : null) });
  assert.equal((await t.start(ALL)).status, 'succeeded');
  assert.equal(t.waits.length, 2);
  failures = 99;
  const run = await t.start(ALL);
  assert.deepEqual([run.outcome_code, (await t.state()).status], ['meta_unavailable', 'Connected']);
});

test('a deleted post is closed and the others go on; a missing permission stops everything', async () => {
  const posts = { list: [] as P[] };
  const t = await setup('facebook', (p) => (posts.list = POSTS(p)));
  posts.list[1].gone = true;
  assert.equal((await t.start(ALL)).status, 'succeeded');
  assert.equal(await t.value(`select string_agg(ingestion_status, ',' order by published_at desc) from public.content_sources where workspace_id = $ws`), 'unavailable,complete');
  const p = await setup('facebook', POSTS, { fail: (path) => (path.endsWith('/comments') ? metaError(403, 10) : null) });
  assert.equal((await p.start(ALL)).outcome_code, 'permission_missing');
  assert.equal((await p.state()).status, 'Permission Required');
});

test('disconnecting forgets the token and unsubscribes, and can delete the data', async () => {
  const t = await setup('facebook', POSTS, { appChange: { webhooks: true } });
  assert.ok(t.server.requests.some((r) => r.path.endsWith('/subscribed_apps') && r.query.get('subscribed_fields') === 'feed'));
  assert.equal((await t.state()).config.webhooks, true);
  await t.start(ALL);
  assert.equal((await t.call({ action: 'disconnect' }, t.viewer)).status, 403);
  assert.equal((await t.call({ action: 'disconnect' })).status, 200);
  assert.equal(t.server.requests.filter((r) => r.path.endsWith('/subscribed_apps')).length, 2);
  assert.deepEqual([(await t.state()).status, (await t.ids()).length > 0], ['Not Configured', true]);
  assert.equal((await t.call({ action: 'start', params: ALL })).status, 409);
  assert.equal((await t.call({ action: 'test' })).body.error.code, 'not_connected');
  await t.connect();
  await t.start(ALL);
  assert.equal((await t.call({ action: 'disconnect', delete_data: true })).status, 200);
  assert.deepEqual([await t.ids(), await t.value(`select count(*) from public.content_sources where workspace_id = $ws`)], ['', '0']);
});

test('an erased commenter does not come back with the next import', async () => {
  const t = await setup('facebook', POSTS);
  await t.start(ALL);
  const id = await t.value(`select social_identity_id from public.comments where workspace_id = $ws and external_comment_id = '${t.page}11'`);
  await t.user('erase_identity', { p_identity: id });
  await t.start(ALL);
  assert.equal(await t.ids(), '15,16', 'their comments and all replies to them are gone');
});

// ------------------------------------------------------------------ webhooks
const hook = (over: Partial<Parameters<typeof handleWebhook>[1]> = {}) => ({ admin, appSecret: () => APP.secret, verifyToken: () => 'verify-me', statusUrl: () => 'https://app.example/privacy', ...over });
const signed = async (body: unknown, secret = APP.secret) => {
  const raw = JSON.stringify(body);
  return new Request('http://x', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${hex(await hmac(secret, raw))}` } });
};
const feed = (page: string, value: Record<string, unknown>) => ({ object: 'page', entry: [{ id: page, time: 1772700000, changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', from: { id: '555', name: 'Real Name' }, created_time: 1772700000, ...value } }] }] });

test('address check: only with the right word', async () => {
  const get = (token: string, mode = 'subscribe', challenge = '1158201444') => handleWebhook(new Request(`http://x/?hub.mode=${mode}&hub.verify_token=${token}&hub.challenge=${encodeURIComponent(challenge)}`), hook());
  const ok = await get('verify-me');
  assert.deepEqual([ok.status, await ok.text()], [200, '1158201444']);
  assert.deepEqual([(await get('wrong')).status, (await get('')).status, (await get('verify-me', 'other')).status, (await get('verify-me', 'subscribe', '<script>')).status], [403, 403, 403, 403]);
});

test('events without a valid signature are refused unread', async () => {
  const no = hook({ admin: async () => assert.fail('must not reach the database') });
  const body = feed('1', { comment_id: '1_2', post_id: '1_1' });
  assert.equal((await handleWebhook(await signed(body, 'other'), no)).status, 403);
  assert.equal((await handleWebhook(new Request('http://x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), no)).status, 403);
  const changed = await signed(body);
  assert.equal((await handleWebhook(new Request('http://x', { method: 'POST', body: JSON.stringify(body) + ' ', headers: changed.headers }), no)).status, 403, 'one more character');
  assert.equal((await handleWebhook(new Request('http://x', { method: 'POST', body: 'x'.repeat(1_000_001) }), no)).status, 413);
  assert.equal((await handleWebhook(new Request('http://x', { method: 'PUT' }), no)).status, 405);
  assert.equal((await handleWebhook(await signed({ object: 'user', entry: [] }), no)).status, 200, 'other events are accepted and dropped');
});

test('only comment events are kept, without names', async () => {
  const fb = await readEvents(feed('10', { comment_id: '1_2', post_id: '10_1', parent_id: '10_1', message: 'hi' }));
  assert.deepEqual({ ...fb[0], hash: '' }, { hash: '', provider: 'facebook', action: 'add', account_id: '10', post_id: '10_1', comment_id: '1_2', parent_id: null, author_id: '555', text: 'hi', published_at: '2026-03-05T08:40:00.000Z' });
  const ig = await readEvents({ object: 'instagram', entry: [{ id: '20', time: 1772700000, changes: [{ field: 'comments', value: { id: '5', parent_id: '4', from: { id: '9', username: 'realname' }, media: { id: '3', media_product_type: 'FEED' }, text: 'yo' } }] }] });
  assert.deepEqual([ig[0].comment_id, ig[0].parent_id, ig[0].post_id], ['5', '4', '3']);
  assert.ok(!/realname|Real Name/.test(JSON.stringify([fb, ig])));
  for (const other of [{ item: 'reaction', comment_id: '1', post_id: '2' }, { verb: 'hide', comment_id: '1', post_id: '2' }, { comment_id: "1' or 1=1", post_id: '2' }, { comment_id: '1' }]) assert.equal((await readEvents(feed('10', other))).length, 0);
  assert.equal((await readEvents(null)).length, 0);
  assert.equal(time('nonsense'), null);
});

test('an event adds a comment to an imported post once, and a removal deletes it', async () => {
  const t = await setup('facebook', POSTS, { open: true, appChange: { webhooks: true } });
  await t.start({ ...MARCH, include_comments: true });
  const send = async (value: Record<string, unknown>) => (await handleWebhook(await signed(feed(t.page, { post_id: `${t.page}_1`, ...value })), hook())).status;
  const add = { comment_id: `${t.page}77`, parent_id: `${t.page}16`, message: 'live' };
  assert.deepEqual([await send(add), await send(add)], [200, 200]);
  assert.equal(await t.ids(), '11,12,13,14,15,16,21,77');
  assert.equal(await t.value(`select count(*) from public.social_identities i join public.comments c on c.social_identity_id = i.id where c.workspace_id = $ws and i.username ~ 'Real'`), '0');
  assert.equal(await t.value(`select count(distinct social_identity_id) from public.comments where workspace_id = $ws and external_comment_id in ('${t.page}77', '${t.page}11')`), '1', 'the same code as in the import');
  await send({ verb: 'remove', comment_id: `${t.page}16` });
  assert.equal(await t.ids(), '11,12,13,14,15,21', 'with its reply');
  await t.call({ action: 'disconnect' });
  await send({ ...add, comment_id: `${t.page}78`, parent_id: `${t.page}_1` });
  assert.equal(await t.ids(), '11,12,13,14,15,21', 'nothing is added after disconnecting');
});

test('when the database fails, Meta is asked to send again and nothing private is logged', async () => {
  const lines: string[] = [];
  const log = console.error;
  console.error = (...a) => void lines.push(a.join(' '));
  try {
    const r = await handleWebhook(await signed(feed('10', { comment_id: '1_2', post_id: '10_1', message: 'private words' })), hook({ admin: async () => { throw new Error('private words 10_1'); } }));
    assert.equal(r.status, 500);
  } finally { console.error = log; }
  assert.ok(lines.some((l) => l.startsWith('webhook not processed')) && !lines.some((l) => /private words|10_1/.test(l)));
});

test('"delete my data": signature checked, connection and data removed, code returned', async () => {
  const t = await setup('facebook', POSTS);
  await t.start(ALL);
  const user = number();
  await sql(`update private.integration_secrets set owner_hash = private.meta_user_hash('${user}') where integration_id = '${(await t.state()).id}'`);
  const b64 = (b: Uint8Array | string) => Buffer.from(b as any).toString('base64url');
  const request = async (secret: string, payload: unknown) => { const p = b64(JSON.stringify(payload)); return `${b64(await hmac(secret, p))}.${p}`; };
  const send = async (value: string) => handleWebhook(new Request('http://x', { method: 'POST', body: new URLSearchParams({ signed_request: value }) }), hook());
  const good = { algorithm: 'HMAC-SHA256', user_id: user };
  assert.equal((await send(await request('other', good))).status, 403);
  assert.equal((await send('')).status, 403);
  assert.equal(await readSignedRequest(APP.secret, await request(APP.secret, { ...good, algorithm: 'none' })), null);
  assert.notEqual(await t.ids(), '', 'nothing happened yet');
  const ok = await send(await request(APP.secret, good));
  const answer = await ok.json() as any;
  assert.ok(ok.status === 200 && /^[0-9a-f]{32}$/.test(answer.confirmation_code) && answer.url === `https://app.example/privacy?deletion=${answer.confirmation_code}`);
  assert.deepEqual([await t.ids(), (await t.state()).status], ['', 'Not Configured']);
});
});
