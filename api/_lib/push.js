import webpush from 'web-push'
import { getSupabaseAdmin } from './supabaseAdmin.js'

// Server-side Web Push (VAPID, no Firebase), same approach as MyStore Hub.
// Buyerdesk is single-user, so a push goes to every saved device.

let vapidReady = null

export function ensureVapid() {
  if (vapidReady !== null) return vapidReady
  const publicKey = process.env.VITE_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  const subject = process.env.VAPID_SUBJECT
  if (!publicKey || !privateKey || !subject) {
    console.error('[push] VAPID env missing: need VITE_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT')
    vapidReady = false
    return false
  }
  webpush.setVapidDetails(subject, publicKey, privateKey)
  vapidReady = true
  return true
}

const SUB_COLS = 'id, user_id, endpoint, p256dh, auth, locale, device_label, user_agent, created_at'

// 404/410: the push service says the endpoint is gone. 400/403: subscribed with
// another VAPID key — only pruned when another device in the same send worked
// (that proves our keys are fine).
const GONE = new Set([404, 410])
const KEY_MISMATCH = new Set([400, 403])

const shortReason = (r) =>
  String(r?.body || r?.message || r || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90)

export async function loadSubscriptions({ userId } = {}) {
  let q = getSupabaseAdmin().from('push_subscriptions').select(SUB_COLS)
  if (userId) q = q.eq('user_id', userId)
  const { data, error } = await q
  if (error) throw new Error(`load subscriptions failed: ${error.code}`)
  return data ?? []
}

/**
 * Sends makePayload(locale) → { title, body, url, tag, requireInteraction? } to
 * each subscription, removes dead ones, and returns per-device results. Never throws.
 */
export async function sendToSubscriptions(subs, makePayload) {
  if (!ensureVapid()) return { delivered: 0, failed: subs.length, results: [], error: 'vapid-not-configured' }
  const settled = await Promise.allSettled(
    subs.map((s) =>
      webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(makePayload(s.locale || 'en')),
        { TTL: 6 * 60 * 60, urgency: 'high' },
      ),
    ),
  )
  const results = settled.map((r, i) => ({
    id: subs[i].id,
    endpoint: subs[i].endpoint,
    ok: r.status === 'fulfilled',
    statusCode: r.status === 'fulfilled' ? (r.value?.statusCode ?? 201) : (r.reason?.statusCode ?? null),
    reason: r.status === 'fulfilled' ? null : shortReason(r.reason),
  }))
  const delivered = results.filter((r) => r.ok).length
  const gone = results.filter((r) => !r.ok && (GONE.has(r.statusCode) || (delivered > 0 && KEY_MISMATCH.has(r.statusCode))))
  for (const r of results) if (!r.ok && !gone.includes(r)) console.error('[push] send failed:', r.id, r.statusCode, r.reason)
  if (gone.length) {
    const { error } = await getSupabaseAdmin()
      .from('push_subscriptions')
      .delete()
      .in('id', gone.map((r) => r.id))
    if (error) console.error('[push] could not remove dead subscriptions:', error.code)
  }
  const removed = new Set(gone.map((r) => r.id))
  return {
    delivered,
    failed: results.length - delivered,
    results: results.map((r) => ({ ...r, removed: removed.has(r.id) })),
  }
}
