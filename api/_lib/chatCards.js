import { HttpError } from './http.js'
import { int64 } from './json.js'
import { deliver } from './shopeeChat.js'
import { getMshDb, mshConfigured } from './mshDb.js'
import { shopeeGet } from './storeApis.js'

// Cards sent from the conversation page: an order, a product, a voucher or a sticker.
// Only Shopee chats can send (Lazada has no IM permission, TikTok no
// customer-service scope on the apps Buyerdesk reuses).
//
// Shopee send_message types used here:
//   order   → content { order_sn }
//   item    → content { item_id }
//   voucher → content { voucher_id, voucher_code }   (not confirmed in Shopee's docs;
//             if Shopee refuses it the bubble fails and the app offers to send
//             the code as text instead)
//   sticker → content { sticker_package_id, sticker_id }  (Shopee's own packs;
//             the same fields Shopee uses for stickers buyers send)

function requireShopee(conv) {
  if (conv.platform !== 'shopee') throw new HttpError(400, `Platform ${conv.platform} not supported yet`)
  if (!conv.buyer_id) throw new HttpError(409, 'Conversation has no buyer_id; run sync first')
}

const str = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : null)
const isId = (v) => /^\d{1,20}$/.test(String(v ?? '').trim())

/** Only plain display fields from the client, for our own bubble (never sent to Shopee). */
function cleanDisplay(raw, keys) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const k of keys) {
    const v = str(raw[k], k === 'image_url' ? 1000 : 200)
    if (v) out[k] = v
  }
  return out
}

/** body: { kind: 'order'|'item'|'voucher'|'sticker', order_sn?, item_id?, voucher_id?, voucher_code?, sticker_package_id?, sticker_id?, display? } */
export async function sendCard({ admin, tokens, conv, clientId, body }) {
  requireShopee(conv)
  const kind = body?.kind
  if (kind === 'order') {
    const orderSn = str(body.order_sn, 64)
    if (!orderSn || !/^[A-Za-z0-9]+$/.test(orderSn)) throw new HttpError(400, 'order_sn required')
    return deliver({
      admin,
      tokens,
      conv,
      clientId,
      messageType: 'order',
      content: { order_sn: orderSn },
      display: cleanDisplay(body.display, ['item_name', 'image_url', 'total', 'status', 'item_count']),
    })
  }
  if (kind === 'item') {
    if (!isId(body.item_id)) throw new HttpError(400, 'item_id required')
    return deliver({
      admin,
      tokens,
      conv,
      clientId,
      messageType: 'item',
      content: { item_id: int64(body.item_id) },
      display: { shop_id: conv.shop_id, ...cleanDisplay(body.display, ['name', 'image_url', 'price']) },
    })
  }
  if (kind === 'voucher') {
    if (!isId(body.voucher_id)) throw new HttpError(400, 'voucher_id required')
    const code = str(body.voucher_code, 40)
    if (!code) throw new HttpError(400, 'voucher_code required')
    return deliver({
      admin,
      tokens,
      conv,
      clientId,
      messageType: 'voucher',
      content: { voucher_id: int64(body.voucher_id), voucher_code: code },
      display: cleanDisplay(body.display, ['name', 'detail', 'end']),
    })
  }
  if (kind === 'sticker') {
    const pack = str(body.sticker_package_id, 64)
    const sticker = str(body.sticker_id, 64)
    const ok = (v) => v && /^[A-Za-z0-9_-]+$/.test(v)
    if (!ok(pack) || !ok(sticker)) throw new HttpError(400, 'sticker_package_id and sticker_id required')
    return deliver({
      admin,
      tokens,
      conv,
      clientId,
      messageType: 'sticker',
      content: { sticker_package_id: pack, sticker_id: sticker },
    })
  }
  throw new HttpError(400, 'kind must be order, item, voucher or sticker')
}

// ---------- pickers ----------

/** Products of this chat's shop, from MyStore Hub's synced catalogue (read only). */
export async function listProducts({ conv, query }) {
  requireShopee(conv)
  if (!mshConfigured()) throw new HttpError(503, 'MyStore Hub database not configured', { code: 'msh_not_configured' })
  const db = getMshDb()
  const { data: stores, error: sErr } = await db
    .from('stores')
    .select('id')
    .eq('platform', 'shopee')
    .eq('shop_id', String(conv.shop_id))
    .eq('is_active', true)
  if (sErr) throw new Error(`MyStore Hub stores: ${sErr.message}`)
  if (!stores?.length) return { products: [], note: 'shop_not_in_mystorehub' }

  // Characters that would break PostgREST's or() filter are dropped.
  const q = String(query ?? '')
    .replace(/[,()*%_\\:."']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  let req = db
    .from('products')
    .select('platform_product_id, title, sku, price, stock, image_url, status')
    .in('store_id', stores.map((s) => s.id))
    .eq('status', 'NORMAL')
    .order('title', { ascending: true })
    .limit(40)
  if (q) req = req.or(`title.ilike.*${q}*,sku.ilike.*${q}*,platform_product_id.eq.${/^\d+$/.test(q) ? q : '0'}`)
  const { data, error } = await req
  if (error) throw new Error(`MyStore Hub products: ${error.message}`)
  return {
    products: (data ?? []).map((p) => ({
      item_id: String(p.platform_product_id),
      name: p.title ?? '',
      sku: p.sku ?? null,
      price: p.price != null ? Number(p.price) : null,
      stock: p.stock,
      image_url: p.image_url ?? null,
    })),
  }
}

const toIso = (s) => (Number(s) > 0 ? new Date(Number(s) * 1000).toISOString() : null)
const num = (v) => (v == null || v === '' ? null : Number(v))

function voucherDetail(v) {
  const parts = []
  const reward = num(v.reward_type)
  if (num(v.percentage) > 0) {
    parts.push(`${num(v.percentage)}% off`)
    if (num(v.max_price) > 0) parts.push(`max RM${num(v.max_price)}`)
  } else if (num(v.discount_amount) > 0) {
    parts.push(`RM${num(v.discount_amount)} off`)
  }
  if (reward === 2 && !parts.length) parts.push('Coins cashback')
  if (num(v.min_basket_price) > 0) parts.push(`min spend RM${num(v.min_basket_price)}`)
  return parts.join(', ')
}

/** Live and upcoming vouchers of this chat's shop, straight from Shopee. */
export async function listVouchers({ tokens, conv }) {
  requireShopee(conv)
  const store = { shop_id: conv.shop_id }
  const out = []
  for (const status of ['ongoing', 'upcoming']) {
    const r = await shopeeGet(store, '/api/v2/voucher/get_voucher_list', { status, page_no: 1, page_size: 100 }, tokens)
    for (const v of r.voucher_list ?? []) out.push({ ...v, _status: status })
  }
  // The list has no min spend or cap: read each live voucher's detail (a handful per shop).
  const details = await Promise.all(
    out.slice(0, 30).map((v) =>
      shopeeGet(store, '/api/v2/voucher/get_voucher', { voucher_id: v.voucher_id }, tokens).catch(() => null),
    ),
  )
  return {
    vouchers: out.map((listed, i) => {
      const v = { ...listed, ...(details[i] ?? {}) }
      return {
        voucher_id: String(v.voucher_id),
        code: v.voucher_code ?? null,
        name: v.voucher_name || v.voucher_code || `#${v.voucher_id}`,
        status: listed._status,
        start: toIso(v.start_time),
        end: toIso(v.end_time),
        product_voucher: num(v.voucher_type) === 2,
        detail: voucherDetail(v),
        used: num(v.current_usage),
        total: num(v.usage_quantity),
      }
    }),
  }
}
