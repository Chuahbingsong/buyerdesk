import crypto from 'crypto'
import { getSupabaseAdmin } from './supabaseAdmin.js'
import { json } from './http.js'

function bearer(req) {
  const h = req.headers.authorization || ''
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null
}

/**
 * Verifies the Supabase user JWT from "Authorization: Bearer <access_token>".
 * Returns the user, or null after sending 401.
 */
export async function requireUser(req, res) {
  const token = bearer(req)
  if (!token) {
    json(res, 401, { error: 'Missing bearer token' })
    return null
  }
  try {
    const { data, error } = await getSupabaseAdmin().auth.getUser(token)
    if (error || !data?.user) {
      json(res, 401, { error: 'Invalid or expired session' })
      return null
    }
    return data.user
  } catch (err) {
    console.error('[auth] verify failed:', String(err?.message ?? err).slice(0, 200))
    json(res, 500, { error: 'Auth not configured' })
    return null
  }
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !b) return false
  const ha = crypto.createHash('sha256').update(a).digest()
  const hb = crypto.createHash('sha256').update(b).digest()
  return crypto.timingSafeEqual(ha, hb)
}

/**
 * Cron auth: "Authorization: Bearer <CRON_SECRET>" (Vercel Cron) or
 * "?secret=<CRON_SECRET>" (external schedulers). Returns false after sending 401.
 */
export function requireCron(req, res) {
  const provided = bearer(req) ?? (typeof req.query?.secret === 'string' ? req.query.secret : '')
  if (safeEqual(provided, process.env.CRON_SECRET)) return true
  json(res, 401, { error: 'Unauthorized' })
  return false
}
