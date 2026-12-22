/**
 * youtube-sync: connect and test a channel, import videos and comments.
 * Secret: YOUTUBE_API_KEY. Actions: connect, test, start, resume; work (internal).
 */
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { createHandler } from '../_shared/handler.ts';
import { background, handOverTo, secret } from '../_shared/runtime.ts';
import { runSyncSlice } from '../_shared/sync.ts';
import { connect, test } from '../_shared/youtube-actions.ts';
import { YouTubeClient } from '../_shared/youtube.ts';

const client = () => new YouTubeClient(secret('YOUTUBE_API_KEY'));

const handler = createHandler({
  kind: 'youtube_sync',
  requireSecrets: () => void secret('YOUTUBE_API_KEY'),
  slice: (admin, run) => runSyncSlice(admin, client(), run),
  actions: { connect: connect(client), test: test(client) },
  background,
  handOver: handOverTo('youtube-sync'),
});

export default { fetch: withSupabase({ auth: ['user', 'secret'] }, handler) };
