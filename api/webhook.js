import { dispatch, json, notImplemented } from './_lib/http.js'

// POST /api/webhook?platform=shopee|lazada|tiktok
// Called by the marketplaces, NOT the browser: no user JWT. Each platform must
// instead be verified by its own signature before anything is trusted.
const PLATFORMS = {
  shopee: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'webhook.shopee', 'Verify Authorization signature (HMAC-SHA256 of url|body with SHOPEE_PARTNER_KEY); upsert conversation + message for chat push codes; respond 200 fast.'),
  },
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
  // Reuse ?action= dispatch keyed by platform.
  req.query.action = platform
  return dispatch(req, res, PLATFORMS)
}
