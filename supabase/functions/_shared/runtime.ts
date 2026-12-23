/** Edge runtime glue: the only shared file that uses Deno. */
import { ApiError } from './errors.ts';

export const env = (name: string): string | undefined => Deno.env.get(name)?.trim() || undefined;

export function secret(name: string): string {
  const value = env(name);
  if (!value) throw new ApiError('not_configured', `${name} is not set on the server. An administrator adds it under Edge Function secrets.`);
  return value;
}

export const background = (work: Promise<unknown>): void => EdgeRuntime.waitUntil(work);

/** Calls this same function with the project's own secret key to run the next slice. */
export const handOverTo = (name: string) => async (runId: string): Promise<void> => {
  const key = JSON.parse(env('SUPABASE_SECRET_KEYS') ?? '{}').default;
  const res = await fetch(`${env('SUPABASE_URL')}/functions/v1/${name}`, {
    method: 'POST',
    headers: { apikey: key, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'work', run_id: runId }),
  });
  // The job stays queued with its place saved; the app then offers Resume.
  if (!res.ok) console.error('hand-over failed', name, runId, res.status);
};
