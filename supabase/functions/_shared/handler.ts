/**
 * Request handling shared by the functions that members call. `ctx` comes from withSupabase, which has
 * already verified the caller: a signed-in user, or our own secret key ('work' only).
 *
 * Users: the database decides, using the caller's own JWT (role, workspace, two-step
 * verification). The admin client is used only after that check.
 */
import { ApiError } from './errors.ts';
import { DbError, type Rpc, type Run, type SliceResult } from './jobs.ts';

interface RpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: { code?: string; message: string } | null }>;
}
export interface Context { authMode: string; supabase: RpcClient; supabaseAdmin: RpcClient }
export type Action = (input: { workspaceId: string; body: any; user: Rpc; admin: Rpc }) => Promise<unknown>;

/** The database functions that decide and keep jobs. Default: those of YouTube and classification. */
export interface Gate {
  authorize: (user: Rpc, workspaceId: string, action: string) => Promise<unknown>;
  start: (user: Rpc, workspaceId: string, params: unknown) => Promise<string>;
  resume: (user: Rpc, runId: unknown) => Promise<string>;
  claim: (admin: Rpc, runId: string) => Promise<Run | null>;
}

export interface HandlerOptions {
  kind: Run['kind'];
  gate?: Gate;
  /** Throws `not_configured` when a server secret is missing. */
  requireSecrets: () => void;
  /** Left out by functions without jobs: start, resume and work are then unknown actions. */
  slice?: (admin: Rpc, run: Run) => Promise<SliceResult>;
  actions: Record<string, Action>;
  background?: (work: Promise<unknown>) => void;
  /** Starts the next slice in a new worker. */
  handOver?: (runId: string) => Promise<unknown>;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const caller = (client: RpcClient): Rpc => async (name, args) => {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new DbError(error.code ?? 'unknown', error.message);
  return data;
};

const STATUS: Record<string, number> = { '42501': 403, P0002: 404, '55000': 409, '22023': 400, '22P02': 400, '22007': 400, '22008': 400 };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });

const defaultGate = (kind: Run['kind']): Gate => ({
  authorize: (user, workspaceId, action) => user('authorize_integration_action', {
    p_workspace: workspaceId, p_action: action === 'start' || action === 'resume' ? (kind === 'youtube_sync' ? 'sync' : 'classify') : action,
  }),
  start: (user, workspaceId, params) => user<string>('start_ingestion_run', { p_workspace: workspaceId, p_kind: kind, p_params: params }),
  resume: (user, runId) => user<string>('resume_ingestion_run', { p_run: runId }),
  claim: (admin, runId) => admin<Run | null>('claim_ingestion_run', { p_run: runId }),
});

export function createHandler(o: HandlerOptions) {
  const gate = o.gate ?? defaultGate(o.kind);
  const work = async (admin: Rpc, runId: string) => {
    const run = await gate.claim(admin, runId);
    if (run && run.kind === o.kind && (await o.slice!(admin, run)) === 'continue') await o.handOver?.(runId);
  };
  const inBackground = (admin: Rpc, runId: string) =>
    o.background?.(work(admin, runId).catch((e) => console.error('background work failed', runId, e instanceof Error ? e.message : 'unknown')));

  return async (req: Request, ctx: Context): Promise<Response> => {
    if (req.method !== 'POST') return fail(405, 'method', 'Use POST.');
    const body = await req.json().catch(() => null);
    const action = body?.action;
    const admin = caller(ctx.supabaseAdmin);
    try {
      if (ctx.authMode === 'secret') {
        if (!o.slice || action !== 'work' || !UUID.test(body.run_id ?? '')) return fail(400, 'invalid', 'Unknown action.');
        inBackground(admin, body.run_id);
        return Response.json({ ok: true }, { status: 202 });
      }

      const user = caller(ctx.supabase);
      const workspaceId = body?.workspace_id;
      if (!UUID.test(workspaceId ?? '')) return fail(400, 'invalid', 'A workspace is required.');

      if (o.slice && (action === 'start' || action === 'resume')) {
        await gate.authorize(user, workspaceId, action);
        o.requireSecrets(); // before a job exists that could not run
        const runId = action === 'start'
          ? await gate.start(user, workspaceId, body.params ?? {})
          : await gate.resume(user, body.run_id);
        inBackground(admin, runId);
        return Response.json({ run_id: runId }, { status: 202 });
      }
      if (typeof action === 'string' && Object.hasOwn(o.actions, action)) {
        await gate.authorize(user, workspaceId, action);
        o.requireSecrets();
        return Response.json(await o.actions[action]({ workspaceId, body, user, admin }));
      }
      return fail(400, 'invalid', 'Unknown action.');
    } catch (error) {
      if (error instanceof ApiError) return fail(error.code === 'not_configured' ? 503 : 422, error.code, error.message);
      if (error instanceof DbError && STATUS[error.code]) return fail(STATUS[error.code], error.code, error.message);
      console.error('request failed', action, error instanceof Error ? error.message : 'unknown');
      return fail(500, 'internal', 'Something went wrong. Please try again.');
    }
  };
}
