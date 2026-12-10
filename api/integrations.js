import { dispatch, notImplemented } from './_lib/http.js'
import { requireUser } from './_lib/auth.js'

// /api/integrations?action=buyer_orders|push_subscribe|push_test — user JWT required.
const ACTIONS = {
  buyer_orders: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'integrations.buyer_orders', 'Proxy to MyStore Hub buyer_orders via _lib/mystorehub.js for { platform, shop_id, buyer_id, buyer_name }.'),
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
