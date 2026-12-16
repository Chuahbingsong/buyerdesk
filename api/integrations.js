import { HttpError, dispatch, json } from './_lib/http.js'
import { requireUser } from './_lib/auth.js'
import { readJsonBody } from './_lib/body.js'
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js'
import { buyerOrders } from './_lib/mystorehub.js'
import { loadConversation } from './_lib/db.js'
import { loadSubscriptions, sendToSubscriptions } from './_lib/push.js'
import { sendTestMorningSummary } from './_lib/storeAlerts.js'

const ORDER_PLATFORMS = new Set(['shopee', 'tiktok']) // what MyStore Hub's buyer_orders supports

// /api/integrations?action=buyer_orders|push_subscribe|push_unsubscribe|push_test|summary_test — user JWT required.
const ACTIONS = {
  // body { conversation_uuid } — buyer identity is read from the DB, not trusted from the client.
  buyer_orders: {
    methods: ['POST'],
    handler: async (req, res) => {
      const body = await readJsonBody(req)
      const conv = await loadConversation(getSupabaseAdmin(), body.conversation_uuid)
      if (!ORDER_PLATFORMS.has(conv.platform) || (!conv.buyer_id && !conv.buyer_name)) {
        return json(res, 200, { orders: [] })
      }
      try {
        const data = await buyerOrders({
          platform: conv.platform,
          shop_id: conv.shop_id,
          buyer_user_id: conv.buyer_id,
          buyer_name: conv.buyer_name,
        })
        return json(res, 200, { orders: Array.isArray(data?.orders) ? data.orders : [] })
      } catch (err) {
        if (err?.status === 404) return json(res, 200, { orders: [], note: 'shop_not_in_mystorehub' })
        throw err
      }
    },
  },
  // body { endpoint, p256dh, auth, locale?, user_agent? } — this device's push subscription.
  push_subscribe: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
      const endpoint = str(body.endpoint, 1000)
      const p256dh = str(body.p256dh, 200)
      const auth = str(body.auth, 100)
      if (!endpoint?.startsWith('https://') || !p256dh || !auth) throw new HttpError(400, 'endpoint, p256dh and auth required')
      const { error } = await getSupabaseAdmin()
        .from('push_subscriptions')
        .upsert(
          {
            user_id: ctx.user.id,
            endpoint,
            p256dh,
            auth,
            locale: body.locale === 'zh-CN' ? 'zh-CN' : 'en',
            user_agent: str(body.user_agent, 300),
          },
          { onConflict: 'endpoint' },
        )
      if (error) throw new Error(`subscription save failed: ${error.code}`)
      return json(res, 200, { ok: true })
    },
  },
  // body { endpoint }
  push_unsubscribe: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      if (typeof body.endpoint !== 'string') throw new HttpError(400, 'endpoint required')
      const { error } = await getSupabaseAdmin()
        .from('push_subscriptions')
        .delete()
        .eq('user_id', ctx.user.id)
        .eq('endpoint', body.endpoint)
      if (error) throw new Error(`subscription delete failed: ${error.code}`)
      return json(res, 200, { ok: true })
    },
  },
  // body { endpoint? } — sends a test push to every device; marks the caller's.
  push_test: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const subs = await loadSubscriptions({ userId: ctx.user.id })
      if (subs.length === 0) return json(res, 200, { ok: true, devices: [] })
      const sent = await sendToSubscriptions(subs, (locale) => ({
        title: locale === 'zh-CN' ? 'Buyerdesk 测试通知' : 'Buyerdesk test notification',
        body:
          locale === 'zh-CN'
            ? '看到这条，就能收到买家未回复提醒。'
            : 'If you can see this, unreplied buyer alerts will reach this device.',
        url: '/settings',
        tag: `test-${Date.now()}`,
      }))
      if (sent.error) return json(res, 500, { error: 'Push not configured', detail: sent.error })
      return json(res, 200, {
        ok: true,
        devices: sent.results.map((r) => ({
          ok: r.ok,
          statusCode: r.statusCode,
          reason: r.reason,
          removed: r.removed,
          thisDevice: r.endpoint === body.endpoint,
        })),
      })
    },
  },
  // Settings → "Send morning summary now". Doesn't use up today's summary.
  summary_test: {
    methods: ['POST'],
    handler: async (req, res) => {
      const r = await sendTestMorningSummary()
      if (!r.ok) return json(res, 500, { error: 'Summary failed', detail: r.error })
      return json(res, 200, r)
    },
  },
}

export default async function handler(req, res) {
  const user = await requireUser(req, res)
  if (!user) return
  return dispatch(req, res, ACTIONS, { user })
}
