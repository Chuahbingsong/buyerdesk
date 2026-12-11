import { createClient } from '@supabase/supabase-js'

// SERVER ONLY. The service-role key bypasses RLS — never import this from src/.
// Created lazily so a missing env var fails the request, not the module load.
let client = null

export function getSupabaseAdmin() {
  if (client) return client
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/rest\/v1\/?$/, '')
    .replace(/\/+$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('SUPABASE_SERVICE_ROLE_KEY / VITE_SUPABASE_URL not configured')
  client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  return client
}
