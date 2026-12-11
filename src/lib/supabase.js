import { createClient } from '@supabase/supabase-js'

// Tolerate a pasted REST URL (…/rest/v1/) or trailing slash: supabase-js needs the bare project URL.
const url = (import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '')
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

/** false when .env.local is missing — main.jsx shows a setup message instead of a blank page. */
export const supabaseConfigured = Boolean(url && anonKey)

// Browser client: anon key only. RLS (001_init.sql) restricts every table to
// authenticated users. The service-role key lives only in /api.
export const supabase = createClient(url || 'http://localhost', anonKey || 'missing', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storageKey: 'buyerdesk-auth',
  },
})
