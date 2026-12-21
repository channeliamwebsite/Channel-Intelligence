/**
 * Build-time switches read from Vite env. Kept free of imports so that demo mode
 * does not download the Supabase client: that is loaded only when auth is on.
 */
export const dataSource: 'demo' | 'supabase' =
  import.meta.env.VITE_DATA_SOURCE === 'supabase' ? 'supabase' : 'demo';

export type AuthMode = 'off' | 'supabase' | 'mock';

/** 'mock' is honoured only in development builds; production falls back to 'off'. */
export const authMode: AuthMode = (() => {
  const raw = import.meta.env.VITE_AUTH_MODE;
  if (raw === 'supabase') return 'supabase';
  if (raw === 'mock' && import.meta.env.DEV) return 'mock';
  return 'off';
})();
