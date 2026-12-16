import { createClient } from '@supabase/supabase-js'

// SERVER ONLY. Read access to MyStore Hub's Supabase (orders, products, stores,
// lazada_shops, tiktok_shops) for the store alerts. Buyerdesk NEVER writes to
// MyStore Hub's database: every alert's bookkeeping lives in Buyerdesk's own
// tables (alert_marks, alert_shop_state, stock_levels). Keep it that way — only
// .select() and .rpc() of read-only functions belong on this client.
//
// MYSTOREHUB_SUPABASE_URL              e.g. https://qwpcxgfrmihosliineoo.supabase.co
// MYSTOREHUB_SUPABASE_SERVICE_ROLE_KEY MyStore Hub's service-role key (server only)

let client = null

export function mshConfigured() {
  return Boolean(process.env.MYSTOREHUB_SUPABASE_URL && process.env.MYSTOREHUB_SUPABASE_SERVICE_ROLE_KEY)
}

export function getMshDb() {
  if (client) return client
  const url = (process.env.MYSTOREHUB_SUPABASE_URL || '')
    .trim()
    .replace(/\/rest\/v1\/?$/, '')
    .replace(/\/+$/, '')
  const key = (process.env.MYSTOREHUB_SUPABASE_SERVICE_ROLE_KEY || '').trim()
  if (!url || !key) throw new Error('MYSTOREHUB_SUPABASE_URL / MYSTOREHUB_SUPABASE_SERVICE_ROLE_KEY not configured')
  client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  return client
}

/** Reads every row of a query in pages of 1000 (PostgREST silently caps a read at 1000). */
export async function selectAll(build, label) {
  const PAGE = 1000
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1)
    if (error) throw new Error(`${label}: ${error.message}`)
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) break
  }
  return out
}

/** Origin of MyStore Hub's web app, for push links (from MYSTOREHUB_API_URL). */
export function mshOrigin() {
  try {
    return new URL(process.env.MYSTOREHUB_API_URL).origin
  } catch {
    return null
  }
}
