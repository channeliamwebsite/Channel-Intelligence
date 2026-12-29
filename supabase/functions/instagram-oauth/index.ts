/**
 * instagram-oauth: connects an Instagram professional account. The owner connects; owners and admins can test and disconnect.
 * Secrets: META_APP_ID, META_APP_SECRET, META_REDIRECT_URL. Actions: begin, complete, select, test, disconnect.
 */
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { createHandler } from '../_shared/handler.ts';
import { oauthOptions } from '../_shared/meta-runtime.ts';

export default { fetch: withSupabase({ auth: ['user'] }, createHandler(oauthOptions('instagram'))) };
