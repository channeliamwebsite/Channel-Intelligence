/** Shared shapes for the two background workers. */

/** Calls a server-only SQL function (migration 0015). Throws DbError on failure. */
export type Rpc = <T = unknown>(name: string, args: Record<string, unknown>) => Promise<T>;

export class DbError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface Run {
  id: string;
  lease: string;
  workspace_id: string;
  kind: 'youtube_sync' | 'comment_classification' | 'facebook_sync' | 'instagram_sync';
  params: Record<string, any>;
  cursor: Record<string, any> | null;
  config: Record<string, any>;
  quota_left: number;
}

/** 'continue' = more work, start another slice. 'done' = finished, failed or taken over. */
export type SliceResult = 'continue' | 'done';

export interface SliceLimits {
  budgetMs: number;
  maxCalls: number;
}
/** Well inside the Edge Function limits (150 s wall clock, 2 s CPU). */
export const DEFAULT_LIMITS: SliceLimits = { budgetMs: 60_000, maxCalls: 40 };
