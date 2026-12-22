/**
 * Build-time switches read from Vite env. Kept free of imports so that demo mode
 * does not download the Supabase client: that is loaded only when auth is on.
 */
export type AuthMode = 'off' | 'supabase' | 'mock';

/** 'mock' is honoured only in development builds; production falls back to 'off'. */
export const authMode: AuthMode = (() => {
  const raw = import.meta.env.VITE_AUTH_MODE;
  if (raw === 'supabase') return 'supabase';
  if (raw === 'mock' && import.meta.env.DEV) return 'mock';
  return 'off';
})();

const rawDataSource = import.meta.env.VITE_DATA_SOURCE || '';

/**
 * Set when the build's data source is unusable: not a known value, or missing while
 * real sign-in is on. DataGate then shows this message instead of any page data, so
 * signed-in users never see demo records by mistake.
 */
export const dataSourceError: string | null =
  rawDataSource === 'demo' || rawDataSource === 'supabase'
    ? null
    : rawDataSource !== ''
      ? `VITE_DATA_SOURCE is "${rawDataSource}", which is not a valid value. Set it to exactly "supabase" (live data) or "demo", then rebuild.`
      : authMode === 'supabase'
        ? 'VITE_DATA_SOURCE is not set for this build, but sign-in is on. Set it to exactly "supabase" (live data) or "demo", then rebuild.'
        : null;

/** Unset means demo only while sign-in is off. A faulty setting never means demo: the store stays empty. */
export const dataSource: 'demo' | 'supabase' =
  rawDataSource === 'supabase' || dataSourceError ? 'supabase' : 'demo';
