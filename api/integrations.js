import { dispatch, json, notImplemented } from './_lib/http.js'
import { requireUser } from './_lib/auth.js'
import { readJsonBody } from './_lib/body.js'
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js'
import { buyerOrders } from './_lib/mystorehub.js'
import { loadConversation } from './_lib/db.js'

const ORDER_PLATFORMS = new Set(['shopee', 'tiktok']) // what MyStore Hub's buyer_orders supports

// /api/integrations?action=buyer_orders|push_subscribe|push_test — user JWT required.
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
  push_subscribe: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'integrations.push_subscribe', 'Upsert { endpoint, p256dh, auth, device_label } into push_subscriptions with user_id = ctx.user.id.'),
  },
  push_test: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'integrations.push_test', "Send a test push to the caller's subscriptions using VAPID_PRIVATE_KEY / VAPID_SUBJECT."),
  },
}

export default async function handler(req, res) {
  const user = await requireUser(req, res)
  if (!user) return
  return dispatch(req, res, ACTIONS, { user })
}
