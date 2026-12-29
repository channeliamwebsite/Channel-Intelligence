/**
 * Connect, choose a Page, test and disconnect, for Facebook and Instagram.
 *
 * Meta returns the browser to our own page with a one-time code. The signed-in member then
 * sends it here, so the code is accepted only from the person who started the sign-in.
 */
import { ApiError } from './errors.ts';
import type { Action, Gate } from './handler.ts';
import type { Rpc } from './jobs.ts';
import { scopesFor, sha256, type Connection, type MetaApp, type MetaClient, type Page, type Provider } from './meta.ts';

export const metaGate = (provider: Provider): Gate => ({
  authorize: (user, workspaceId, action) => user('authorize_meta_action', {
    p_workspace: workspaceId, p_provider: provider,
    p_action: ['start', 'resume'].includes(action) ? 'sync' : ['begin', 'complete', 'select'].includes(action) ? 'connect' : action,
  }),
  start: (user, workspaceId, params) => user<string>('start_meta_run', { p_workspace: workspaceId, p_provider: provider, p_params: params }),
  resume: (user, runId) => user<string>('resume_meta_run', { p_run: runId }),
  claim: (admin, runId) => admin('claim_meta_run', { p_run: runId, p_provider: provider }),
});

const actorOf = (user: Rpc, workspaceId: string, provider: Provider) =>
  user<string>('authorize_meta_action', { p_workspace: workspaceId, p_provider: provider, p_action: 'connect' });

/** Why a Page cannot be used, or null. Reading comments of others needs the right to moderate the Page. */
function obstacle(page: Page, provider: Provider): string | null {
  if (!page.token || !page.tasks.some((t) => t === 'MODERATE' || t === 'MANAGE')) return 'You need the right to moderate this Page.';
  if (provider === 'instagram' && !page.instagram) return 'No Instagram professional account is linked to this Page.';
  return null;
}

const connectionOf = (admin: Rpc, workspaceId: string, provider: Provider) =>
  admin<Connection | null>('get_meta_connection', { p_workspace: workspaceId, p_provider: provider });

export function metaActions(provider: Provider, app: () => MetaApp, client: () => MetaClient): Record<string, Action> {
  const name = provider === 'facebook' ? 'Facebook' : 'Instagram';
  return {
    begin: async ({ workspaceId, user, admin }) => {
      const actor = await actorOf(user, workspaceId, provider);
      const random = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]!);
      const state = `${provider}.${random}`;
      await admin('begin_meta_login', { p_workspace: workspaceId, p_actor: actor, p_provider: provider, p_state_hash: await sha256(state) });
      return { url: client().loginUrl(provider, state) };
    },

    complete: async ({ workspaceId, body, user, admin }) => {
      const actor = await actorOf(user, workspaceId, provider);
      const { code, state } = body;
      if (typeof code !== 'string' || typeof state !== 'string' || !code || code.length > 2000 || state.length > 200) throw new ApiError('login_failed', 'The sign-in is incomplete. Press Connect again.');
      // Used up first: the code is not even looked at for a state we did not hand out.
      await admin('use_meta_state', { p_workspace: workspaceId, p_actor: actor, p_provider: provider, p_state_hash: await sha256(state) });
      const meta = client();
      const token = await meta.exchangeCode(code);
      const who = await meta.inspect(token);
      const missing = scopesFor(provider, app().webhooks).filter((s) => !who.scopes.includes(s));
      if (missing.length > 0) throw new ApiError('permission_missing', `These permissions were not given: ${missing.join(', ')}. Press Connect again and allow all of them.`);
      const pages = await meta.pages(token, provider);
      if (pages.length === 0) throw new ApiError('no_pages', 'Meta lists no Facebook Page for this account. Use an account with a role on the Page, and tick the Page during sign-in.');
      await admin('save_meta_login', {
        p_workspace: workspaceId, p_actor: actor, p_provider: provider, p_token: token, p_meta_user: who.userId, p_scopes: who.scopes, p_access_until: who.accessUntil,
      });
      return { pages: pages.map((p) => ({ id: p.id, name: p.name, instagram: p.instagram?.username ?? null, obstacle: obstacle(p, provider) })) };
    },

    select: async ({ workspaceId, body, user, admin }) => {
      const actor = await actorOf(user, workspaceId, provider);
      const meta = client();
      const token = await admin<string>('get_meta_login', { p_workspace: workspaceId, p_actor: actor, p_provider: provider });
      const page = (await meta.pages(token, provider)).find((p) => p.id === body.page_id);
      if (!page) throw new ApiError('no_pages', 'This Page is not among the Pages of your account.');
      const problem = obstacle(page, provider);
      if (problem) throw new ApiError('page_not_usable', problem);
      const config = { page_id: page.id, instagram_id: page.instagram?.id };
      const { label } = await meta.account(provider, config, page.token);   // the token must work before it is kept
      let webhooks = false;
      if (app().webhooks) webhooks = await meta.subscribe(page.id, page.token).then(() => true, () => false);
      await admin('save_meta_connection', {
        p_workspace: workspaceId, p_actor: actor, p_provider: provider, p_token: page.token,
        p_account: { page_id: page.id, page_name: page.name, instagram_id: page.instagram?.id, username: page.instagram?.username, webhooks },
      });
      return { account: { title: label }, webhooks, webhooks_wanted: app().webhooks };
    },

    test: async ({ workspaceId, admin }) => {
      const connection = await connectionOf(admin, workspaceId, provider);
      if (!connection) throw new ApiError('not_connected', `Connect ${name} first.`);
      const meta = client();
      const save = (code: string | null, message: string | null, label: string | null) => admin('record_meta_check', {
        p_workspace: workspaceId, p_provider: provider, p_code: code, p_message: message, p_label: label, p_units: meta.takeUnits(),
      });
      try {
        const { label } = await meta.account(provider, connection, connection.token);
        await save(null, null, label);
        return { account: { title: label } };
      } catch (error) {
        // A short outage or a used-up limit does not mean that the connection is wrong.
        if (error instanceof ApiError && !error.transient && error.code !== 'rate_limited') await save(error.code === 'not_found' ? 'account_unavailable' : error.code, error.message, null);
        throw error;
      }
    },

    disconnect: async ({ workspaceId, body, user, admin }) => {
      const connection = await connectionOf(admin, workspaceId, provider);
      // Unsubscribing is a courtesy: without a connection our side ignores the Page's events anyway.
      if (connection && !connection.shared && app().webhooks) await client().unsubscribe(connection.page_id, connection.token).catch(() => undefined);
      await user('disconnect_meta', { p_workspace: workspaceId, p_provider: provider, p_delete_data: body.delete_data === true });
      return { ok: true };
    },
  };
}
