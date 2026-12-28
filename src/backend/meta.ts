/**
 * Facebook Page and Instagram connections and imports (live mode only).
 *
 * The browser only passes on the one-time code that Meta gives after sign-in. Access tokens
 * stay on the server: no answer to the browser contains one.
 */
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSupabase } from '../lib/supabase';
import { check, refresh, rpc, ws } from './api';
import { queryClient } from './queryClient';
import { fetchJobs, IMPORTED, invoke, isActive, type IntegrationState, type JobRow } from './youtube';

export type MetaProvider = 'facebook' | 'instagram';
export const META_PROVIDERS: MetaProvider[] = ['facebook', 'instagram'];
export const META_NAME: Record<MetaProvider, string> = { facebook: 'Facebook', instagram: 'Instagram' };

export interface MetaState extends Omit<IntegrationState, 'provider' | 'config'> {
  provider: MetaProvider;
  config: { page_id?: string; page_name?: string; instagram_id?: string; webhooks?: boolean; daily_quota_budget?: number };
  /** False = nothing can be imported. Changed only by a migration, after the privacy and legal approval. */
  collection_enabled: boolean;
  token_expires_at: string | null;
}
export interface MetaPart {
  state: MetaState | null;
  job: JobRow | null;
  totals: { posts: number; failed_posts: number; comments: number; replies: number; needs_refresh: number };
}
export type MetaOverview = Record<MetaProvider, MetaPart>;
export interface MetaPage { id: string; name: string; instagram: string | null; obstacle: string | null }
export interface MetaSyncOptions { from?: string; to?: string; include_comments: boolean; max_posts?: number; max_comments?: number; full_refresh?: boolean }

async function fetchOverview(): Promise<MetaOverview> {
  const [states, totals, ...jobs] = await Promise.all([
    getSupabase().from('integrations')
      .select('provider,status,status_detail,account_label,config,pilot_mode,collection_enabled,token_expires_at,last_synced_at,last_tested_at,last_error,quota_day,quota_units_used')
      .eq('workspace_id', ws()).in('provider', META_PROVIDERS).then((r) => check(r) as unknown as MetaState[]),
    rpc<Record<MetaProvider, MetaPart['totals']>>('meta_overview', { p_workspace: ws() }),
    ...META_PROVIDERS.map((p) => fetchJobs(`${p}_sync`, 1)),
  ]);
  const part = (p: MetaProvider): MetaPart => ({
    state: states.find((s) => s.provider === p) ?? null, job: jobs[META_PROVIDERS.indexOf(p)][0] ?? null, totals: totals[p],
  });
  return { facebook: part('facebook'), instagram: part('instagram') };
}

const running = (o: MetaOverview | undefined) => META_PROVIDERS.some((p) => isActive(o?.[p].job ?? null));

/** Polls every 3 seconds only while an import is active. */
export function useMetaOverview(workspaceId: string) {
  const query = useQuery({
    queryKey: ['ws', workspaceId, 'meta-overview'], queryFn: fetchOverview, refetchInterval: (q) => (running(q.state.data) ? 3000 : false),
  });
  const active = running(query.data);
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) void refresh(...IMPORTED).catch(() => undefined);
    wasActive.current = active;
  }, [active]);
  return query;
}

async function thenReload<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } finally {
    await queryClient.invalidateQueries({ queryKey: ['ws', ws(), 'meta-overview'] });
  }
}

export interface LoginAnswer { provider: MetaProvider; state: string; code: string | null }

/** Reads Meta's answer from the address after sign-in, or null when there is none. */
export function readLoginAnswer(search: string): LoginAnswer | null {
  const q = new URLSearchParams(search);
  const state = q.get('state') ?? '';
  const provider = META_PROVIDERS.find((p) => state.startsWith(`${p}.`));
  return provider && (q.has('code') || q.has('error') || q.has('error_code')) ? { provider, state, code: q.get('code') } : null;
}

export const metaApi = {
  begin: (p: MetaProvider) => invoke<{ url: string }>(`${p}-oauth`, { action: 'begin' }),
  complete: (a: LoginAnswer) => invoke<{ pages: MetaPage[] }>(`${a.provider}-oauth`, { action: 'complete', code: a.code, state: a.state }),
  select: (p: MetaProvider, pageId: string) =>
    thenReload(invoke<{ account: { title: string }; webhooks: boolean; webhooks_wanted: boolean }>(`${p}-oauth`, { action: 'select', page_id: pageId })),
  test: (p: MetaProvider) => thenReload(invoke<{ account: { title: string } }>(`${p}-oauth`, { action: 'test' })),
  disconnect: (p: MetaProvider, deleteData: boolean) => thenReload(invoke(`${p}-oauth`, { action: 'disconnect', delete_data: deleteData })),
  sync: (p: MetaProvider, params: MetaSyncOptions) => thenReload(invoke(`${p}-sync`, { action: 'start', params })),
  resume: (p: MetaProvider, job: JobRow) => thenReload(invoke(`${p}-sync`, { action: 'resume', run_id: job.id })),
  cancel: (job: JobRow) => thenReload(rpc<void>('cancel_ingestion_run', { p_run: job.id })),
};
