import { getSupabaseAdmin } from './supabaseAdmin.js'
import { createTokenCache } from './mystorehub.js'
import { syncShopee } from './shopeeChat.js'
import { loadSubscriptions, sendToSubscriptions } from './push.js'

/**
 * ============================================================
 *  HOOK: notifyNewMessage(conversation, message)
 *  Called by the Shopee webhook for every NEW buyer message.
 *  Still a no-op: alerts are sent for chats left UNREPLIED too
 *  long instead (notifyUnreplied below), so a quick reply never
 *  causes a push. Keep it fast and never throw.
 * ============================================================
 */
// eslint-disable-next-line no-unused-vars
export async function notifyNewMessage(conversation, message) {}

// ---------- unreplied chat alerts ----------

export const DEFAULT_ALERT_MINUTES = 15
const MAX_AGE_HOURS = 24 // older buyer messages never alert (first run, long breaks)
const MAX_PER_RUN = 50

const TEXT = {
  en: {
    waited: (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`),
    one: (w) => `Shopee buyer waiting ${w}`,
    many: (n) => `${n} Shopee chats waiting for a reply`,
    more: (n) => `+${n} more`,
  },
  'zh-CN': {
    waited: (m) => (m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分钟` : `${m} 分钟`),
    one: (w) => `Shopee 买家已等待 ${w}`,
    many: (n) => `${n} 个 Shopee 聊天待回复`,
    more: (n) => `另有 ${n} 个`,
  },
}
const textFor = (locale) => TEXT[locale] ?? TEXT.en

export function unrepliedPayload(rows, shopNames, locale, now = Date.now()) {
  const t = textFor(locale)
  const name = (r) => r.buyer_name || 'Buyer'
  if (rows.length === 1) {
    const r = rows[0]
    const minutes = Math.max(1, Math.round((now - Date.parse(r.last_message_at)) / 60000))
    const shop = shopNames[r.shop_id] || r.shop_id
    return {
      title: t.one(t.waited(minutes)),
      body: `${name(r)} · ${shop}${r.last_message_text ? `\n${String(r.last_message_text).slice(0, 120)}` : ''}`,
      url: `/chat/${r.id}`,
      tag: `unreplied-${r.id}`,
      requireInteraction: true,
    }
  }
  const shown = rows.slice(0, 3).map(name).join(', ')
  return {
    title: t.many(rows.length),
    body: rows.length > 3 ? `${shown} ${t.more(rows.length - 3)}` : shown,
    url: '/?tab=unreplied',
    tag: 'unreplied-batch',
    requireInteraction: true,
  }
}

async function loadAlertSettings(admin) {
  const { data, error } = await admin
    .from('app_settings')
    .select('unreplied_alert_enabled, unreplied_alert_minutes')
    .eq('id', 1)
    .maybeSingle()
  if (error) throw new Error(`settings lookup failed: ${error.code} (run 002_replies_alerts.sql)`)
  return {
    enabled: data?.unreplied_alert_enabled ?? true,
    minutes: data?.unreplied_alert_minutes ?? DEFAULT_ALERT_MINUTES,
  }
}

/**
 * Cron job (every 5 min, see docs/SETUP.md): refresh Shopee conversations so
 * replies sent from Seller Centre count, then push once per buyer message that
 * has waited longer than the setting. Shopee only.
 */
export async function notifyUnreplied() {
  const admin = getSupabaseAdmin()
  const settings = await loadAlertSettings(admin)
  if (!settings.enabled) return { skipped: 'disabled' }

  const subs = await loadSubscriptions()
  if (subs.length === 0) return { skipped: 'no-devices' }

  // Page 1 per shop is enough: a waiting chat is always among the newest.
  let sync = null
  try {
    sync = await syncShopee({ admin, tokens: createTokenCache(), full: false })
  } catch (err) {
    console.error('[unreplied] sync failed, using stored data:', String(err?.message ?? err).slice(0, 120))
  }

  const { data: rows, error } = await admin.rpc('claim_unreplied_conversations', {
    p_minutes: settings.minutes,
    p_max_hours: MAX_AGE_HOURS,
    p_limit: MAX_PER_RUN,
  })
  if (error) throw new Error(`claim failed: ${error.code}`)
  if (!rows?.length) return { minutes: settings.minutes, sync, claimed: 0 }

  const { data: shops } = await admin.from('shops').select('shop_id, shop_name').eq('platform', 'shopee')
  const shopNames = Object.fromEntries((shops ?? []).map((s) => [s.shop_id, s.shop_name]))

  const now = Date.now()
  const sent = await sendToSubscriptions(subs, (locale) => unrepliedPayload(rows, shopNames, locale, now))
  console.log(`[unreplied] ${rows.length} chat(s), ${sent.delivered} delivered, ${sent.failed} failed`)
  return { minutes: settings.minutes, sync, claimed: rows.length, delivered: sent.delivered, failed: sent.failed }
}
