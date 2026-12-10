// Server-to-server client for MyStore Hub. MyStore Hub owns the platform tokens
// and order data; Buyerdesk never stores tokens.
//
// MyStore Hub side (already built): api/tiktok.js?action=get_token|buyer_orders,
// POST JSON, header x-buyerdesk-secret = its BUYERDESK_API_SECRET, which must
// equal MYSTOREHUB_API_SECRET here.

export async function callMyStoreHub(action, body) {
  const base = process.env.MYSTOREHUB_API_URL
  const secret = process.env.MYSTOREHUB_API_SECRET
  if (!base || !secret) throw new Error('MYSTOREHUB_API_URL / MYSTOREHUB_API_SECRET not configured')

  const res = await fetch(`${base.replace(/\/$/, '')}/api/tiktok?action=${encodeURIComponent(action)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-buyerdesk-secret': secret },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`MyStore Hub ${action} failed (${res.status})`)
  return data
}

// TODO: getToken({ platform, shop_id }) -> callMyStoreHub('get_token', …), cache per request only.
// TODO: getBuyerOrders({ platform, shop_id, buyer_user_id, buyer_name }) -> callMyStoreHub('buyer_orders', …)
