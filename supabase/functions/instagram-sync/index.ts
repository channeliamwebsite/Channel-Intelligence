/**
 * instagram-sync: imports posts, comments and replies of an Instagram professional account.
 * Secrets: as instagram-oauth. Actions: start, resume; work (internal).
 */
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { createHandler } from '../_shared/handler.ts';
import { syncOptions } from '../_shared/meta-runtime.ts';

export default { fetch: withSupabase({ auth: ['user', 'secret'] }, createHandler(syncOptions('instagram'))) };
