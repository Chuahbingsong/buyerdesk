// Server-to-server client for MyStore Hub, which owns the platform tokens and
// order data. Buyerdesk NEVER stores or refreshes tokens; it asks MyStore Hub
// for a valid one and keeps it in memory for the current invocation only.
//
// MYSTOREHUB_API_URL is the full function URL, e.g.
//   https://mystorehub.vercel.app/api/tiktok
// Requests: POST ${MYSTOREHUB_API_URL}?action=…, header x-buyerdesk-secret.

export class MyStoreHubError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'MyStoreHubError'
    this.status = status
  }
}

async function post(action, body, { timeoutMs = 8000 } = {}) {
  const base = process.env.MYSTOREHUB_API_URL
  const secret = process.env.MYSTOREHUB_API_SECRET
  if (!base || !secret) throw new MyStoreHubError(500, 'MYSTOREHUB_API_URL / MYSTOREHUB_API_SECRET not configured')

  const url = `${base}${base.includes('?') ? '&' : '?'}action=${encodeURIComponent(action)}`
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-buyerdesk-secret': secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw new MyStoreHubError(504, `${action}: ${err?.name === 'TimeoutError' ? 'timeout' : 'network error'}`)
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new MyStoreHubError(res.status, `${action} failed (${res.status})`)
  return data
}

/** → { access_token, expires_at }. The token is never logged. */
export async function getToken(platform, shopId, opts) {
  const data = await post('get_token', { platform, shop_id: String(shopId) }, opts)
  if (!data?.access_token) throw new MyStoreHubError(502, 'get_token returned no access_token')
  return { access_token: data.access_token, expires_at: data.expires_at ?? null }
}

/** → { orders: [...] } (newest first, max 20 — see MyStore Hub api/_lib/buyerdesk.js). */
export async function buyerOrders({ platform, shop_id, buyer_user_id, buyer_name }, opts) {
  return post(
    'buyer_orders',
    {
      platform,
      shop_id: String(shop_id),
      ...(buyer_user_id ? { buyer_user_id: String(buyer_user_id) } : {}),
      ...(buyer_name ? { buyer_name } : {}),
    },
    opts,
  )
}

/**
 * Per-invocation token cache. Create one per request; never store module-wide
 * (warm Vercel instances would otherwise reuse tokens across requests).
 */
export function createTokenCache() {
  const pending = new Map()
  return {
    get(platform, shopId, opts) {
      const key = `${platform}:${shopId}`
      if (!pending.has(key)) {
        pending.set(
          key,
          getToken(platform, shopId, opts).catch((err) => {
            pending.delete(key)
            throw err
          }),
        )
      }
      return pending.get(key)
    },
  }
}
