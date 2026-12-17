// Placeholders a quick reply can use. Filled from the open chat and the order
// chosen in the order panel (newest order unless you tap another one).
export const QUICK_REPLY_VARS = ['buyer_name', 'order_number', 'tracking_number', 'shop_name']
export const ORDER_VARS = ['order_number', 'tracking_number']

const PATTERN = /\{\s*(buyer_name|order_number|tracking_number|shop_name)\s*\}/gi

/** Lower-case variable names used in body, without duplicates. */
export function varsIn(body) {
  return [...new Set([...String(body ?? '').matchAll(PATTERN)].map((m) => m[1].toLowerCase()))]
}

export const needsOrder = (body) => varsIn(body).some((v) => ORDER_VARS.includes(v))

/**
 * ctx: { conversation, shopName, order } → { text, missing }
 * A placeholder with no value is left as-is (e.g. "{tracking_number}") so it is
 * obvious in the message box before sending.
 */
export function fillQuickReply(body, { conversation, shopName, order } = {}) {
  const values = {
    buyer_name: conversation?.buyer_name,
    shop_name: shopName,
    order_number: order?.order_number,
    tracking_number: order?.tracking_number,
  }
  const missing = new Set()
  const text = String(body ?? '').replace(PATTERN, (whole, name) => {
    const v = values[name.toLowerCase()]
    if (v == null || String(v).trim() === '') {
      missing.add(name.toLowerCase())
      return whole
    }
    return String(v)
  })
  return { text, missing: [...missing] }
}
