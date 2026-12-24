/** Connect and Test for the YouTube channel. */
import { ApiError } from './errors.ts';
import type { Action } from './handler.ts';
import { parseChannelInput, type YouTubeClient } from './youtube.ts';

export const connect = (client: () => YouTubeClient): Action => async ({ workspaceId, body, user, admin }) => {
  const by = parseChannelInput(body.channel);
  const yt = client();
  const actor = await user<string>('authorize_integration_action', { p_workspace: workspaceId, p_action: 'connect' });
  const channel = await yt.channel(by); // stored details are YouTube's answer, not the typed text
  await admin('save_youtube_connection', { p_workspace: workspaceId, p_actor: actor, p_channel: channel });
  await admin('record_integration_check', { p_workspace: workspaceId, p_provider: 'youtube', p_ok: true, p_message: null, p_units: yt.takeUnits() });
  return { channel: { id: channel.channel_id, title: channel.title } };
};

export const test = (client: () => YouTubeClient): Action => async ({ workspaceId, body, admin }) => {
  const yt = client();
  try {
    const channel = await yt.channel(parseChannelInput(body.channel));
    // YouTube's details may be kept for 30 days, so a test also renews them.
    await admin('refresh_youtube_channel', { p_workspace: workspaceId, p_channel: channel });
    await admin('record_integration_check', { p_workspace: workspaceId, p_provider: 'youtube', p_ok: true, p_message: null, p_units: yt.takeUnits() });
    return { channel: { id: channel.channel_id, title: channel.title } };
  } catch (error) {
    // Running out of quota or a short outage does not mean the connection is wrong.
    if (error instanceof ApiError && !error.transient && !['quota_exhausted', 'invalid_channel'].includes(error.code)) {
      await admin('record_integration_check', { p_workspace: workspaceId, p_provider: 'youtube', p_ok: false, p_message: error.message, p_units: yt.takeUnits() });
    }
    throw error;
  }
};
