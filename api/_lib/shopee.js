import crypto from 'crypto'
import { int64, parseJsonSafe, stringifyInt64 } from './json.js'

// Shopee Open Platform v2 — SellerChat. Shop-level calls only.
// Tokens come from MyStore Hub (see mystorehub.js); never log them.

const HOST = 'https://partner.shopeemobile.com'
const CHAT = '/api/v2/sellerchat'

export class ShopeeError extends Error {
  constructor(code, publicMessage, requestId, httpStatus) {
    super(`Shopee ${code}`)
    this.name = 'ShopeeError'
    this.code = String(code || 'unknown')
    this.publicMessage = publicMessage ? String(publicMessage).slice(0, 200) : undefined
    this.requestId = requestId
    this.httpStatus = httpStatus
  }
}

function partner() {
  const id = process.env.SHOPEE_PARTNER_ID
  const key = process.env.SHOPEE_PARTNER_KEY
  if (!id || !key) throw new ShopeeError('config', 'SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY not configured')
  return { id: String(id).trim(), key }
}

/** hex HMAC-SHA256(partner_key, partner_id + path + timestamp + access_token + shop_id) */
export function signShopRequest(path, timestamp, accessToken, shopId) {
  const { id, key } = partner()
  return crypto.createHmac('sha256', key).update(`${id}${path}${timestamp}${accessToken}${shopId}`).digest('hex')
}

/**
 * auth: { shopId, accessToken }
 * Treats a 200 with a non-empty `error`, or without a `response` object, as a failure.
 */
async function call(auth, { method, name, base = CHAT, query = {}, json, form, timeoutMs = 8000 }) {
  const { id } = partner()
  const path = `${base}/${name}`
  const timestamp = Math.floor(Date.now() / 1000)
  const params = new URLSearchParams({
    partner_id: id,
    timestamp: String(timestamp),
    access_token: auth.accessToken,
    shop_id: String(auth.shopId),
    sign: signShopRequest(path, timestamp, auth.accessToken, auth.shopId),
  })
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') params.set(k, String(v))

  const init = { method, signal: AbortSignal.timeout(timeoutMs), headers: {} }
  if (json !== undefined) {
    init.headers['Content-Type'] = 'application/json'
    init.body = stringifyInt64(json)
  } else if (form) {
    init.body = form
  }

  let res
  try {
    res = await fetch(`${HOST}${path}?${params}`, init)
  } catch (err) {
    throw new ShopeeError(err?.name === 'TimeoutError' ? 'timeout' : 'network', `${name} request failed`)
  }

  const text = await res.text()
  let body
  try {
    body = text ? parseJsonSafe(text) : null
  } catch {
    throw new ShopeeError('bad_json', `${name}: HTTP ${res.status}`, undefined, res.status)
  }
  if (body?.error) throw new ShopeeError(body.error, body.message, body.request_id, res.status)
  if (!res.ok) throw new ShopeeError(`http_${res.status}`, name, body?.request_id, res.status)
  if (!body || body.response == null || typeof body.response !== 'object') {
    throw new ShopeeError('empty_response', `${name} returned success without a response`, body?.request_id, res.status)
  }
  return body.response
}

// ---------- API helpers ----------

/** opts: { direction: 'latest'|'older', type: 'all'|'pinned'|'unread', page_size, next_timestamp_nano } */
export function getConversationList(auth, { direction = 'latest', type = 'all', page_size = 25, next_timestamp_nano } = {}) {
  return call(auth, {
    method: 'GET',
    name: 'get_conversation_list',
    query: { direction, type, page_size, next_timestamp_nano },
  })
}

export function getOneConversation(auth, conversationId, opts = {}) {
  return call(auth, { method: 'GET', name: 'get_one_conversation', query: { conversation_id: conversationId }, ...opts })
}

/** opts: { conversation_id, offset?, page_size? } → { messages, page_result } */
export function getMessage(auth, { conversation_id, offset, page_size = 50 }) {
  return call(auth, { method: 'GET', name: 'get_message', query: { conversation_id, offset, page_size } })
}

/** content: { text } | { image_url } | … ; to_id is the buyer's user id. */
export function sendMessage(auth, { to_id, message_type, content }) {
  return call(auth, { method: 'POST', name: 'send_message', json: { to_id: int64(to_id), message_type, content } })
}

/**
 * Buyer of one order (order API, same shop token). Used when an order link has
 * no buyer_user_id (orders synced before MyStore Hub stored it).
 * → { buyer_user_id, buyer_username } | null
 */
export async function getOrderBuyer(auth, orderSn) {
  const r = await call(auth, {
    method: 'GET',
    base: '/api/v2/order',
    name: 'get_order_detail',
    query: { order_sn_list: orderSn, response_optional_fields: 'buyer_user_id,buyer_username' },
  })
  const o = (r.order_list ?? [])[0]
  if (!o) return null
  return {
    buyer_user_id: o.buyer_user_id != null ? String(o.buyer_user_id) : null,
    buyer_username: o.buyer_username ?? null,
  }
}

export function readConversation(auth, { conversation_id, last_read_message_id }) {
  return call(auth, {
    method: 'POST',
    name: 'read_conversation',
    json: { conversation_id: int64(conversation_id), last_read_message_id: String(last_read_message_id) },
  })
}

/** file: { data: Buffer, filename, contentType } → { url, thumbnail, ... } */
export function uploadImage(auth, file) {
  const form = new FormData()
  form.append('file', new Blob([file.data], { type: file.contentType }), file.filename || 'image.jpg')
  return call(auth, { method: 'POST', name: 'upload_image', form, timeoutMs: 15000 })
}

// ---------- push (webhook) ----------

/** Authorization header = hex HMAC-SHA256(partner_key, callback_url + '|' + raw_body) */
/**
 * Shopee signs pushes with the "Live Push Partner Key" from Console → Push Mechanism,
 * which is separate from the API partner key. Falls back to SHOPEE_PARTNER_KEY.
 */
function pushKey() {
  const key = process.env.SHOPEE_PUSH_PARTNER_KEY || process.env.SHOPEE_PARTNER_KEY
  if (!key) throw new ShopeeError('config', 'SHOPEE_PUSH_PARTNER_KEY not configured')
  return key
}

export function verifyPushSignature(callbackUrl, rawBody, authorization) {
  if (!authorization) return false
  const key = pushKey()
  const expected = crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${callbackUrl}|`), rawBody]))
    .digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(String(authorization).trim().toLowerCase())
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

// ---------- normalisation ----------

/** Seconds, milliseconds, microseconds or nanoseconds (number or numeric string) → ISO UTC. */
export function toIsoTime(v) {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).trim())
  if (!Number.isFinite(n) || n <= 0) return null
  let ms
  if (n < 1e11) ms = n * 1000 // seconds
  else if (n < 1e14) ms = n // milliseconds
  else if (n < 1e17) ms = n / 1e3 // microseconds
  else ms = n / 1e6 // nanoseconds
  const d = new Date(Math.floor(ms))
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

const PRODUCT_TYPES = new Set(['item', 'product', 'item_list', 'bundle_message', 'add_on_deal_item'])

/** Short text for conversations.last_message_text. */
export function messagePreview(type, content) {
  const c = typeof content === 'object' && content ? content : {}
  if (type === 'text') return (c.text ?? '').slice(0, 300)
  if (type === 'image') return '[Image]'
  if (PRODUCT_TYPES.has(type)) return '[Product]'
  if (type === 'order') return '[Order]'
  if (type === 'voucher') return '[Voucher]'
  if (type === 'sticker') return '[Sticker]'
  if (type === 'video') return '[Video]'
  return type ? `[${type}]` : ''
}

export function parseContent(content) {
  if (typeof content === 'string') {
    try {
      return parseJsonSafe(content)
    } catch {
      return { text: content }
    }
  }
  return content && typeof content === 'object' ? content : {}
}

const same = (a, b) => a !== undefined && a !== null && b !== undefined && b !== null && String(a) === String(b)

/** True when the message was sent by the shop side (app, Seller Centre, or this app). */
export function isFromShop(m, shopId) {
  return same(m.from_shop_id, shopId) || same(m.from_id, shopId)
}

export function roleFor(m, shopId, buyerId) {
  if (buyerId && same(m.from_id, buyerId)) return 'buyer'
  if (isFromShop(m, shopId)) return 'seller'
  return buyerId ? 'seller' : 'buyer'
}

/** get_conversation_list / get_one_conversation item → conversations row (no local-only fields). */
export function mapConversation(c, shopId) {
  const content = parseContent(c.latest_message_content)
  const buyerId = c.to_id != null ? String(c.to_id) : null
  return {
    platform: 'shopee',
    shop_id: String(shopId),
    conversation_id: String(c.conversation_id),
    buyer_id: buyerId,
    buyer_name: c.to_name ?? null,
    buyer_avatar: c.to_avatar || null,
    unread_count: Number(c.unread_count) || 0,
    last_message_text: c.latest_message_type ? messagePreview(c.latest_message_type, content) : null,
    last_message_at: toIsoTime(c.last_message_timestamp),
    last_message_from: c.latest_message_from_id == null ? null : same(c.latest_message_from_id, buyerId) ? 'buyer' : 'seller',
  }
}

/** get_message item / push payload → messages row. */
export function mapMessage(m, { conversationUuid, shopId, buyerId }) {
  const type = m.message_type || 'text'
  const content = parseContent(m.content)
  return {
    conversation_uuid: conversationUuid,
    platform: 'shopee',
    message_id: String(m.message_id),
    from_role: roleFor(m, shopId, buyerId),
    message_type: type,
    text: type === 'text' ? (content.text ?? null) : null,
    content,
    status: 'sent',
    created_at: toIsoTime(m.created_timestamp ?? m.created_at ?? m.timestamp) ?? new Date().toISOString(),
  }
}
