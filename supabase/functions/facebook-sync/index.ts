/**
 * facebook-sync: imports posts, comments and replies of a Facebook Page.
 * Secrets: as facebook-oauth. Actions: start, resume; work (internal).
 */
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { createHandler } from '../_shared/handler.ts';
import { syncOptions } from '../_shared/meta-runtime.ts';

export default { fetch: withSupabase({ auth: ['user', 'secret'] }, createHandler(syncOptions('facebook'))) };
