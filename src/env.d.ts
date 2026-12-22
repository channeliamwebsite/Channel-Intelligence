/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * 'demo': in-browser demo data (also the default while sign-in is off).
   * 'supabase': live workspace data. Required when VITE_AUTH_MODE=supabase: a missing or
   * misspelled value shows a configuration error, never demo data.
   */
  readonly VITE_DATA_SOURCE?: 'demo' | 'supabase';
  /**
   * Authentication, independent of the data source.
   *   'off' (default) – no login; demo identity with full permissions (today's behaviour).
   *   'supabase'      – real Supabase Auth (login, invitations, MFA, recovery).
   *   'mock'          – DEVELOPMENT ONLY: in-browser fake auth backend for local testing.
   *                     Ignored in production builds.
   */
  readonly VITE_AUTH_MODE?: 'off' | 'supabase' | 'mock';
  /** Project URL, e.g. https://<ref>.supabase.co (public). */
  readonly VITE_SUPABASE_URL?: string;
  /** Publishable key (sb_publishable_...). Public by design; RLS protects the data. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
