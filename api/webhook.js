import { dispatch, json, notImplemented } from './_lib/http.js'
import { handleShopeePush } from './_lib/shopeeWebhook.js'

// Shopee's push signature covers the exact raw bytes, so Vercel must not parse the body.
export const config = { api: { bodyParser: false } }

// POST /api/webhook?platform=shopee|lazada|tiktok
// Called by the marketplaces, NOT the browser: no user JWT. Each platform is
// verified by its own signature instead.
const PLATFORMS = {
  shopee: { methods: ['POST'], handler: handleShopeePush },
  lazada: {
    methods: ['POST'],
    handler: (req, res) => notImplemented(res, 'webhook.lazada', 'Verify Lazada push signature; upsert conversation + message.'),
  },
  tiktok: {
    methods: ['POST'],
    handler: (req, res) => notImplemented(res, 'webhook.tiktok', 'Verify TikTok Shop webhook signature; upsert conversation + message.'),
  },
}

export default async function handler(req, res) {
  const platform = String(req.query?.platform ?? '')
  if (!PLATFORMS[platform]) return json(res, 400, { error: 'Unknown or missing ?platform=', allowed: Object.keys(PLATFORMS) })
  req.query.action = platform
  return dispatch(req, res, PLATFORMS)
}
