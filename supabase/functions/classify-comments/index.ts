/**
 * classify-comments: labels imported comments with Gemini, on request only.
 * Secrets: GEMINI_API_KEY, optional GEMINI_MODEL. Actions: test, start, resume; work (internal).
 */
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { runClassifySlice } from '../_shared/classify.ts';
import { ApiError } from '../_shared/errors.ts';
import { DEFAULT_MODEL, GeminiClient } from '../_shared/gemini.ts';
import { createHandler } from '../_shared/handler.ts';
import { background, env, handOverTo, secret } from '../_shared/runtime.ts';

const client = () => new GeminiClient(secret('GEMINI_API_KEY'), env('GEMINI_MODEL') ?? DEFAULT_MODEL);

const handler = createHandler({
  kind: 'comment_classification',
  requireSecrets: () => void secret('GEMINI_API_KEY'),
  slice: (admin, run) => runClassifySlice(admin, client(), run),
  actions: {
    test: async ({ workspaceId, admin }) => {
      const gemini = client();
      const save = (ok: boolean, message: string) =>
        admin('record_integration_check', { p_workspace: workspaceId, p_provider: 'gemini', p_ok: ok, p_message: message, p_units: 0 });
      try {
        await gemini.check();
      } catch (error) {
        if (error instanceof ApiError && !error.transient) await save(false, error.message);
        throw error;
      }
      await save(true, `Model ${gemini.model}`);
      return { model: gemini.model };
    },
  },
  background,
  handOver: handOverTo('classify-comments'),
});

export default { fetch: withSupabase({ auth: ['user', 'secret'] }, handler) };
