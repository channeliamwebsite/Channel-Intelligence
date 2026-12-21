import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase browser client.
 *
 * Only the project URL and the PUBLISHABLE key are used here. Both are public by
 * design: every table is protected by Row Level Security, and anything that needs
 * the secret key runs in Edge Functions, never in the browser.
 *
 * Data comes from the demo layer unless VITE_DATA_SOURCE=supabase (then src/backend/*
 * reads and writes the database; needs VITE_AUTH_MODE=supabase). Demo stays the default.
 */
const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export { authMode, dataSource, type AuthMode } from './runtimeConfig';

export const isSupabaseConfigured = Boolean(url && publishableKey);

let client: SupabaseClient | null = null;

/** Returns the shared client. Throws if the Supabase env variables are missing. */
export function getSupabase(): SupabaseClient {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase is not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local',
    );
  }
  client ??= createClient(url!, publishableKey!, {
    auth: {
      persistSession: true, // session survives reloads (localStorage)
      autoRefreshToken: true,
      // Redirects are completed explicitly by /auth/callback (code, token_hash or
      // implicit tokens), so the client does not consume the URL on its own.
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  });
  return client;
}
