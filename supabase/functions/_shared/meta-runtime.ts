/** Reads the Meta settings of this server. Uses Deno through runtime.ts. */
import { ApiError } from './errors.ts';
import type { HandlerOptions } from './handler.ts';
import { metaActions, metaGate } from './meta-actions.ts';
import { runMetaSlice } from './meta-sync.ts';
import { MetaClient, type MetaApp, type Provider } from './meta.ts';
import { background, env, handOverTo, secret } from './runtime.ts';

const app = (provider: Provider) => (): MetaApp => {
  const redirectUrl = secret('META_REDIRECT_URL');
  if (!/^https:\/\/[^?#]+$/.test(redirectUrl)) throw new ApiError('not_configured', 'META_REDIRECT_URL must be an https address without ? or #.');
  return {
    id: secret('META_APP_ID'), secret: secret('META_APP_SECRET'), redirectUrl,
    configId: env(provider === 'facebook' ? 'META_FACEBOOK_CONFIG_ID' : 'META_INSTAGRAM_CONFIG_ID'), webhooks: env('META_WEBHOOKS') === 'on',
  };
};

export const oauthOptions = (provider: Provider): HandlerOptions => ({
  kind: `${provider}_sync`, gate: metaGate(provider), requireSecrets: () => void app(provider)(),
  actions: metaActions(provider, app(provider), () => new MetaClient(app(provider)())),
});

export const syncOptions = (provider: Provider): HandlerOptions => ({
  kind: `${provider}_sync`, gate: metaGate(provider), requireSecrets: () => void app(provider)(), actions: {},
  slice: (admin, run) => runMetaSlice(admin, new MetaClient(app(provider)()), provider, run),
  background, handOver: handOverTo(`${provider}-sync`),
});
