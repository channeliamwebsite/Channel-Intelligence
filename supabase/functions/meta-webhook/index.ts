/**
 * meta-webhook: receives Meta's events and deletion requests. Open to the internet, so every
 * message must carry Meta's signature.
 * Secrets: META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN, META_REDIRECT_URL.
 */
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { ApiError } from '../_shared/errors.ts';
import { DbError, type Rpc } from '../_shared/jobs.ts';
import { handleWebhook } from '../_shared/meta-webhook.ts';
import { secret } from '../_shared/runtime.ts';

export default {
  fetch: withSupabase({ auth: 'none' }, async (req: Request, ctx: any) => {
    const admin: Rpc = async (name, args) => {
      const { data, error } = await ctx.supabaseAdmin.rpc(name, args);
      if (error) throw new DbError(error.code ?? 'unknown', error.message);
      return data;
    };
    try {
      return await handleWebhook(req, {
        admin, appSecret: () => secret('META_APP_SECRET'), verifyToken: () => secret('META_WEBHOOK_VERIFY_TOKEN'),
        statusUrl: () => new URL('/privacy', secret('META_REDIRECT_URL')).toString(),
      });
    } catch (error) {
      console.error('webhook failed', error instanceof ApiError ? error.code : 'unknown');
      return new Response('Not available', { status: 503 });
    }
  }),
};
