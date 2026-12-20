import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// True only when both values are present and look like real values
// (not the placeholders from .env.example).
export const isSupabaseConfigured = Boolean(
  url &&
    anonKey &&
    url.startsWith('http') &&
    !url.includes('your-project-ref') &&
    !anonKey.includes('your-anon'),
);

// Only the anon/publishable key is used in the frontend.
// Data stays private because Row Level Security policies in
// supabase/schema.sql restrict every row to its owner.
// NEVER use a service-role key in frontend code.
export const supabase = isSupabaseConfigured
  ? createClient(url, anonKey, {
      auth: {
        // PKCE: the OAuth/email-link code returned in the URL can only be
        // exchanged by this same browser, which holds the secret verifier.
        // Safer than the old implicit flow, where tokens travelled in the URL.
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
