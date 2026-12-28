/**
 * YouTube import and comment classification (live mode only).
 *
 * The browser never talks to YouTube or Gemini and never sees their keys: it calls our
 * Edge Functions with the user's session, and reads progress from the database.
 */
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSupabase } from '../lib/supabase';
import type { IntegrationStatus } from '../types';
import { check, refresh, rpc, ws, type Domain } from './api';
import { AppError, toAppError } from './errors';
import { queryClient } from './queryClient';

export interface IntegrationState {
  provider: 'youtube' | 'gemini' | 'facebook' | 'instagram';
  status: IntegrationStatus;
  status_detail: string | null;
  account_label: string | null;
  config: { channel_id?: string; handle?: string; thumbnail_url?: string; daily_quota_budget?: number };
  /** Imports are limited to chosen videos and to the owner. Enforced by the database. */
  pilot_mode: boolean;
  last_synced_at: string | null;
  last_tested_at: string | null;
  last_error: string | null;
  quota_day: string | null;
  quota_units_used: number;
}
export interface JobRow {
  id: string;
  kind: 'youtube_sync' | 'comment_classification' | 'facebook_sync' | 'instagram_sync';
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  outcome_code: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  lease_expires_at: string | null;
  items_total: number | null;
  items_fetched: number;
  items_inserted: number;
  items_failed: number;
  videos_found: number;
  videos_processed: number;
  cursor: { phase?: string } | null;
}
export interface Overview {
  youtube: IntegrationState | null;
  gemini: IntegrationState | null;
  sync: JobRow | null;
  classification: JobRow | null;
  totals: {
    videos: number; comments: number; pending: number; failed_videos: number; classification_failed: number;
    comments_disabled: number; unavailable_videos: number; needs_refresh: number;
  };
}

const JOB_COLUMNS = 'id,kind,status,outcome_code,error,created_at,updated_at,finished_at,lease_expires_at,items_total,items_fetched,items_inserted,items_failed,videos_found,videos_processed,cursor';

/** The newest jobs of one kind. Row Level Security limits them to the member's workspace. */
export const fetchJobs = async (kind: JobRow['kind'], limit: number) =>
  check(await getSupabase().from('ingestion_runs').select(JOB_COLUMNS).eq('workspace_id', ws()).eq('kind', kind)
    .order('created_at', { ascending: false }).limit(limit)) as JobRow[];

async function fetchOverview(): Promise<Overview> {
  const db = getSupabase();
  const id = ws();
  const latest = async (kind: JobRow['kind']) => (await fetchJobs(kind, 1))[0] ?? null;
  const [integrations, sync, classification, totals] = await Promise.all([
    db.from('integrations').select('provider,status,status_detail,account_label,config,pilot_mode,last_synced_at,last_tested_at,last_error,quota_day,quota_units_used')
      .eq('workspace_id', id).in('provider', ['youtube', 'gemini']).then((r) => check(r) as unknown as IntegrationState[]),
    latest('youtube_sync'),
    latest('comment_classification'),
    rpc<Overview['totals']>('ingestion_overview', { p_workspace: id }),
  ]);
  const of = (p: IntegrationState['provider']) => integrations.find((i) => i.provider === p) ?? null;
  return { youtube: of('youtube'), gemini: of('gemini'), sync, classification, totals };
}

export const isActive = (job: JobRow | null): boolean => job?.status === 'queued' || job?.status === 'running';

/** The worker stopped without reporting back (for example during a deploy). Safe to resume. */
export function isStalled(job: JobRow | null): boolean {
  if (!job || !isActive(job)) return false;
  const since = job.status === 'running' && job.lease_expires_at ? new Date(job.lease_expires_at) : new Date(job.updated_at);
  return Date.now() - since.getTime() > (job.status === 'running' ? 15_000 : 120_000);
}

export const IMPORTED: Domain[] = ['sources', 'comments', 'identities', 'analyses', 'integrations'];

/** Connection, job progress and totals. Polls every 3 seconds only while a job is active. */
export function useYouTubeOverview(workspaceId: string) {
  const query = useQuery({
    queryKey: ['ws', workspaceId, 'youtube-overview'],
    queryFn: fetchOverview,
    refetchInterval: (q) => (isActive(q.state.data?.sync ?? null) || isActive(q.state.data?.classification ?? null) ? 3000 : false),
  });
  // When a job ends, load what it imported into the pages.
  const active = isActive(query.data?.sync ?? null) || isActive(query.data?.classification ?? null);
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) void refresh(...IMPORTED).catch(() => undefined);
    wasActive.current = active;
  }, [active]);
  return query;
}

const reload = () => queryClient.invalidateQueries({ queryKey: ['ws', ws(), 'youtube-overview'] });

/** Calls an Edge Function and turns its error answer into a readable message. */
export async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke(name, { body: { workspace_id: ws(), ...body } });
  if (!error) return data as T;
  const response = (error as { context?: unknown }).context;
  if (!(response instanceof Response)) {
    throw new AppError('network', 'The import service could not be reached. It may not be deployed yet.');
  }
  const answer = (await response.json().catch(() => null))?.error as { code?: string; message?: string } | undefined;
  if (!answer?.message) {
    throw response.status === 401
      ? new AppError('auth', 'Your session has expired. Please sign in again.')
      : new AppError('unknown', response.status === 404 ? 'The import service is not deployed yet.' : 'The import service failed. Please try again.');
  }
  throw /^[0-9A-Z]{5}$/.test(answer.code ?? '') ? toAppError(answer) : new AppError('state', answer.message, undefined, answer.code);
}

/** Runs a change, then reloads the status whether it worked or not (a failed test is also news). */
async function thenReload<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } finally {
    await reload();
  }
}

export interface SyncOptions {
  from?: string; to?: string; include_comments: boolean; full_refresh?: boolean; video_ids?: string[]; max_comments?: number;
}

/** The video ID from an ID or any usual YouTube link, or null. */
export function parseVideoId(input: string): string | null {
  const text = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  const link = text.match(
    /^(?:https?:\/\/)?(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:$|[?&#/])/);
  return link?.[1] ?? null;
}

export const youtubeApi = {
  connect: (channel: string) => thenReload(invoke<{ channel: { title: string } }>('youtube-sync', { action: 'connect', channel })),
  test: (channel: string) => thenReload(invoke<{ channel: { title: string } }>('youtube-sync', { action: 'test', channel })),
  disconnect: () => thenReload(rpc<void>('disconnect_youtube', { p_workspace: ws() })),
  sync: (params: SyncOptions) => thenReload(invoke('youtube-sync', { action: 'start', params })),
  testGemini: () => thenReload(invoke<{ model: string }>('classify-comments', { action: 'test' })),
  classify: (params: { max_items: number; retry_failed?: boolean }) => thenReload(invoke('classify-comments', { action: 'start', params })),
  resume: (job: JobRow) =>
    thenReload(invoke(job.kind === 'youtube_sync' ? 'youtube-sync' : 'classify-comments', { action: 'resume', run_id: job.id })),
  cancel: (job: JobRow) => thenReload(rpc<void>('cancel_ingestion_run', { p_run: job.id })),
};
