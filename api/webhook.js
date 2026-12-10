import { dispatch, json, notImplemented } from './_lib/http.js'
import { handleShopeePush } from './_lib/shopeeWebhook.js'

// Shopee's push signature covers the exact raw bytes. Plain Vercel Node functions
// parse req.body lazily, so readRawBody reads the stream before anything touches req.body.
// (`config.api.bodyParser` is a Next.js-only setting and is ignored here.)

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
