import crypto from 'crypto'
import { HttpError } from './http.js'
import { buyerOrders } from './mystorehub.js'
import { CONVERSATION_COLS, MESSAGE_COLS, applyLastMessage, isUuid } from './db.js'
import {
  getConversationList,
  getMessage,
  getOneConversation,
  getOrderBuyer,
  mapConversation,
  mapMessage,
  readConversation,
  sendMessage,
  toIsoTime,
  uploadImage,
} from './shopee.js'

// Shopee limits enforced/flagged here and mirrored in the composer.
export const MAX_TEXT = 600
const STALE_BUYER_MS = 7 * 24 * 60 * 60 * 1000
const SELLER_STREAK = 5

async function shopAuth(tokens, shopId) {
  const { access_token } = await tokens.get('shopee', shopId)
  return { shopId: String(shopId), accessToken: access_token }
}

function requireShopee(conv) {
  if (conv.platform !== 'shopee') throw new HttpError(400, `Platform ${conv.platform} not supported yet`)
  if (!conv.buyer_id) throw new HttpError(409, 'Conversation has no buyer_id; run sync first')
}

// A chat opened from an order for a buyer who has never chatted with the shop.
// Shopee only creates the conversation when the first message goes out, so until
// then the row holds conversation_id 'pending:<buyer_id>'. The first send puts
// an order card ahead of the seller's message (Shopee: "If 2 users have no
// existing conversation, the message must contain order information"), then the
// row takes the real conversation_id. Same row, same uuid: the open chat stays.
export const PENDING_PREFIX = 'pending:'
export const isPending = (conv) => String(conv?.conversation_id ?? '').startsWith(PENDING_PREFIX)

/**
 * Gives a pending row its real conversation_id. If the webhook or a sync already
 * stored the real conversation as its own row, its messages move into the
 * pending row and that duplicate is removed.
 */
export async function adoptPending(admin, conv, realConversationId) {
  const realId = String(realConversationId)
  const { data: dup, error: dupErr } = await admin
    .from('conversations')
    .select('id')
    .eq('platform', conv.platform)
    .eq('shop_id', String(conv.shop_id))
    .eq('conversation_id', realId)
    .maybeSingle()
  if (dupErr) throw new Error(`conversation lookup failed: ${dupErr.code}`)
  if (dup && dup.id !== conv.id) {
    const { error: mvErr } = await admin.from('messages').update({ conversation_uuid: conv.id }).eq('conversation_uuid', dup.id)
    if (mvErr) throw new Error(`message move failed: ${mvErr.code}`)
    const { error: delErr } = await admin.from('conversations').delete().eq('id', dup.id)
    if (delErr) throw new Error(`duplicate delete failed: ${delErr.code}`)
  }
  const { error } = await admin.from('conversations').update({ conversation_id: realId }).eq('id', conv.id)
  if (error) throw new Error(`conversation adopt failed: ${error.code}`)
  return { ...conv, conversation_id: realId }
}

/** Pending row of this buyer in this shop, if any. */
export async function findPending(admin, shopId, buyerId) {
  if (!buyerId) return null
  const { data, error } = await admin
    .from('conversations')
    .select(CONVERSATION_COLS)
    .eq('platform', 'shopee')
    .eq('shop_id', String(shopId))
    .eq('conversation_id', `${PENDING_PREFIX}${buyerId}`)
    .maybeSingle()
  if (error) throw new Error(`pending lookup failed: ${error.code}`)
  return data
}

/** Newest order of this buyer with this shop (MyStore Hub), for the opening order card. */
async function latestOrder(conv) {
  let orders = []
  try {
    const data = await buyerOrders({ platform: 'shopee', shop_id: conv.shop_id, buyer_user_id: conv.buyer_id, buyer_name: conv.buyer_name })
    orders = Array.isArray(data?.orders) ? data.orders : []
  } catch (err) {
    console.warn('[pending] buyer orders failed:', err?.status ?? err?.code ?? 'error')
  }
  const o = orders.find((x) => x?.order_number && /^[A-Za-z0-9]+$/.test(String(x.order_number)))
  if (!o) {
    throw Object.assign(new Error('no order'), {
      name: 'ShopeeError',
      code: 'no_order',
      publicMessage: 'Shopee only lets a new chat start with an order, and no order from this buyer was found for this shop.',
    })
  }
  const items = o.items ?? []
  const display = {}
  if (items[0]?.name) display.item_name = String(items[0].name).slice(0, 200)
  if (items[0]?.image_url) display.image_url = String(items[0].image_url).slice(0, 1000)
  if (o.total_amount != null) display.total = String(o.total_amount)
  if (o.status) display.status = String(o.status)
  if (items.length) display.item_count = String(items.reduce((n, i) => n + (Number(i.quantity) || 1), 0))
  return { orderSn: String(o.order_number), display }
}

/** After a send on a pending row: find the conversation Shopee made and adopt it. */
async function settlePending(admin, auth, conv, sent) {
  let realId = sent?.conversation_id != null && String(sent.conversation_id) !== '0' ? String(sent.conversation_id) : null
  if (!realId) {
    try {
      const hit = await findOnShopee(auth, { buyerId: String(conv.buyer_id) })
      if (hit?.conversation_id != null) realId = String(hit.conversation_id)
    } catch (err) {
      console.warn('[pending] conversation lookup failed:', err?.code ?? 'error')
    }
  }
  // Not found yet: the webhook or the next sync adopts the row by buyer_id.
  return realId ? adoptPending(admin, conv, realId) : conv
}

// ---------- sync ----------

const nowNano = () => (BigInt(Date.now()) * 1000000n).toString()

const SYNC_FIELDS = ['buyer_id', 'buyer_name', 'buyer_avatar', 'unread_count', 'last_message_text', 'last_message_from']

function changed(next, prev) {
  if (!prev) return true
  if (SYNC_FIELDS.some((k) => (next[k] ?? null) !== (prev[k] ?? null))) return true
  const a = next.last_message_at ? Date.parse(next.last_message_at) : null
  const b = prev.last_message_at ? Date.parse(prev.last_message_at) : null
  return a !== b
}

async function syncShop({ admin, tokens, shopId, full }) {
  const auth = await shopAuth(tokens, shopId)
  const maxPages = full ? 10 : 1
  const list = []
  let cursor = null
  for (let page = 0; page < maxPages; page++) {
    // Always walk backwards from "now": direction 'latest' without a start time
    // returns the OLDEST conversations first (seen in prod: 2024 chats on top).
    const r = await getConversationList(auth, {
      direction: 'older',
      type: 'all',
      page_size: 25,
      next_timestamp_nano: cursor ?? nowNano(),
    })
    list.push(...(r.conversations ?? []))
    const next = r.page_result?.next_cursor?.next_message_time_nano
    if (!r.page_result?.more || !next || String(next) === String(cursor)) break
    cursor = next
  }

  const byId = new Map()
  for (const c of list) if (c?.conversation_id != null) byId.set(String(c.conversation_id), mapConversation(c, shopId))
  const rows = [...byId.values()]
  if (rows.length === 0) return { fetched: 0, upserted: 0 }

  // Chats opened from an order before the buyer had one take their real id here.
  const { data: pendings, error: pErr } = await admin
    .from('conversations')
    .select(CONVERSATION_COLS)
    .eq('platform', 'shopee')
    .eq('shop_id', String(shopId))
    .like('conversation_id', `${PENDING_PREFIX}%`)
  if (pErr) throw new Error(`pending lookup failed: ${pErr.code}`)
  for (const p of pendings ?? []) {
    const hit = rows.find((r) => r.buyer_id && r.buyer_id === p.buyer_id)
    if (hit) await adoptPending(admin, p, hit.conversation_id)
  }

  // Only write rows that actually changed: every write is a realtime event.
  const { data: existing, error: exErr } = await admin
    .from('conversations')
    .select('conversation_id, buyer_id, buyer_name, buyer_avatar, unread_count, last_message_text, last_message_at, last_message_from')
    .eq('platform', 'shopee')
    .eq('shop_id', String(shopId))
    .in('conversation_id', rows.map((r) => r.conversation_id))
  if (exErr) throw new Error(`existing lookup failed: ${exErr.code}`)
  const prev = new Map(existing.map((e) => [e.conversation_id, e]))
  const toWrite = rows.filter((r) => changed(r, prev.get(r.conversation_id)))

  if (toWrite.length) {
    const { error } = await admin.from('conversations').upsert(toWrite, { onConflict: 'platform,shop_id,conversation_id' })
    if (error) throw new Error(`conversation upsert failed: ${error.code}`)
  }
  return { fetched: rows.length, upserted: toWrite.length }
}

export async function syncShopee({ admin, tokens, full }) {
  const { data: shops, error } = await admin
    .from('shops')
    .select('shop_id, shop_name')
    .eq('platform', 'shopee')
    .eq('active', true)
  if (error) throw new Error(`shops lookup failed: ${error.code}`)

  const results = await Promise.allSettled(shops.map((s) => syncShop({ admin, tokens, shopId: s.shop_id, full })))
  const summary = { shops: shops.length, fetched: 0, upserted: 0, failed: [] }
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      summary.fetched += r.value.fetched
      summary.upserted += r.value.upserted
    } else {
      const code = r.reason?.code ?? r.reason?.status ?? 'error'
      console.error('[sync] shop failed:', shops[i].shop_id, code)
      summary.failed.push({ shop_id: shops[i].shop_id, shop_name: shops[i].shop_name, code: String(code) })
    }
  })
  return summary
}

// ---------- messages (history backfill) ----------

export async function backfillMessages({ admin, tokens, conv, before }) {
  requireShopee(conv)
  if (isPending(conv)) return { messages: [], next_offset: null, has_more: false }
  const auth = await shopAuth(tokens, conv.shop_id)
  const r = await getMessage(auth, { conversation_id: conv.conversation_id, offset: before || undefined, page_size: 50 })
  const raw = r.messages ?? []
  const rows = raw
    .filter((m) => m?.message_id != null)
    .map((m) => mapMessage(m, { conversationUuid: conv.id, shopId: conv.shop_id, buyerId: conv.buyer_id }))

  let messages = []
  if (rows.length) {
    // ignoreDuplicates: existing rows are not rewritten (no realtime UPDATE spam).
    const { error } = await admin.from('messages').upsert(rows, { onConflict: 'platform,message_id', ignoreDuplicates: true })
    if (error) throw new Error(`message upsert failed: ${error.code}`)
    const { data, error: selErr } = await admin
      .from('messages')
      .select(MESSAGE_COLS)
      .eq('platform', 'shopee')
      .in('message_id', rows.map((m) => m.message_id))
      .order('created_at', { ascending: true })
    if (selErr) throw new Error(`message reload failed: ${selErr.code}`)
    messages = data

    // Latest page: Shopee is the source of truth for replies sent outside
    // Buyerdesk (Seller Centre / Shopee app), which may never reach the webhook.
    // Move the conversation's last message (and replied/unread state) forward.
    if (!before && messages.length) {
      const newest = messages.filter((m) => m.status !== 'failed').at(-1)
      if (newest) await applyLastMessage(admin, conv, newest)
    }
  }

  const nextOffset = r.page_result?.next_offset ? String(r.page_result.next_offset) : null
  return {
    messages,
    next_offset: nextOffset,
    has_more: Boolean(nextOffset) && raw.length > 0 && nextOffset !== String(before ?? ''),
  }
}

// ---------- send / upload ----------

/** Non-blocking Shopee-policy warnings, computed from stored history. */
async function sendWarnings(admin, convUuid) {
  const [{ data: lastBuyer }, { data: recent }] = await Promise.all([
    admin
      .from('messages')
      .select('created_at')
      .eq('conversation_uuid', convUuid)
      .eq('from_role', 'buyer')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from('messages')
      .select('from_role, status')
      .eq('conversation_uuid', convUuid)
      .neq('from_role', 'system')
      .order('created_at', { ascending: false })
      .limit(SELLER_STREAK),
  ])
  const warnings = []
  if (lastBuyer && Date.now() - Date.parse(lastBuyer.created_at) > STALE_BUYER_MS) warnings.push('buyer_inactive_7d')
  const streak = (recent ?? []).filter((m) => m.status !== 'failed')
  if (streak.length >= SELLER_STREAK && streak.every((m) => m.from_role === 'seller')) warnings.push('seller_streak_5')
  return warnings
}

/**
 * Insert 'sending' row → send_message → mark 'sent' with the real message_id,
 * or 'failed' with the error. The row id is the client's optimistic id so the
 * realtime INSERT/UPDATE merge into the same bubble.
 */
export async function deliver({ admin, tokens, conv, clientId, messageType, content, text, display }) {
  const id = isUuid(clientId) ? clientId : crypto.randomUUID()

  const { data: existing } = await admin.from('messages').select(MESSAGE_COLS).eq('id', id).maybeSingle()
  const staleSending =
    existing?.status === 'sending' && Date.now() - Date.parse(existing.created_at) > 2 * 60 * 1000
  if (existing && existing.status !== 'failed' && !staleSending) {
    // Duplicate submit of a message already sending/sent: don't send twice.
    return { message: existing, warnings: [] }
  }

  const warnings = await sendWarnings(admin, conv.id)

  const pending = {
    id,
    conversation_uuid: conv.id,
    platform: 'shopee',
    message_id: `local:${id}`,
    from_role: 'seller',
    message_type: messageType,
    text: text ?? null,
    // display: extra fields for our own bubble (names, prices); only `content` goes to Shopee.
    // BigInt ids (int64 for Shopee) are stored as strings: JSON can't hold a BigInt.
    content: Object.fromEntries(
      Object.entries({ ...display, ...content }).map(([k, v]) => [k, typeof v === 'bigint' ? String(v) : v]),
    ),
    status: 'sending',
    created_at: new Date().toISOString(),
  }
  const { error: insErr } = await admin.from('messages').upsert(pending, { onConflict: 'id' })
  if (insErr) throw new Error(`pending insert failed: ${insErr.code}`)

  let sent
  try {
    const auth = await shopAuth(tokens, conv.shop_id)
    if (isPending(conv) && messageType !== 'order') {
      // No chat yet: Shopee needs order information first, so the buyer's
      // newest order card goes out ahead of this message and opens the chat.
      const { orderSn, display: orderDisplay } = await latestOrder(conv)
      const opened = await deliver({ admin, tokens, conv, messageType: 'order', content: { order_sn: orderSn }, display: orderDisplay })
      if (opened.conversation) conv = opened.conversation
    }
    sent = await sendMessage(auth, { to_id: conv.buyer_id, message_type: messageType, content })
    if (!sent?.message_id) throw Object.assign(new Error('no message_id'), { name: 'ShopeeError', code: 'empty_message_id' })
    if (isPending(conv)) conv = await settlePending(admin, auth, conv, sent)
  } catch (err) {
    // An HttpError here comes from the opening order card of a pending chat.
    const code = String(err?.extra?.code ?? err?.code ?? err?.status ?? 'error')
    const detail = err?.extra?.detail ?? err?.publicMessage
    const { data: failed } = await admin
      .from('messages')
      .update({ status: 'failed', content: { ...pending.content, send_error: code, send_error_detail: detail } })
      .eq('id', id)
      .select(MESSAGE_COLS)
      .maybeSingle()
    console.error('[send] failed:', conv.shop_id, code, err?.requestId ?? '')
    throw new HttpError(502, 'Send failed', { code, detail, row: failed, warnings })
  }

  const finalRow = {
    message_id: String(sent.message_id),
    status: 'sent',
    created_at: toIsoTime(sent.created_timestamp) ?? pending.created_at,
  }
  let { data: row, error: updErr } = await admin.from('messages').update(finalRow).eq('id', id).select(MESSAGE_COLS).single()

  if (updErr?.code === '23505') {
    // The webhook already stored this message under its real id: drop ours.
    await admin.from('messages').delete().eq('id', id)
    const { data: real } = await admin
      .from('messages')
      .select(MESSAGE_COLS)
      .eq('platform', 'shopee')
      .eq('message_id', finalRow.message_id)
      .single()
    row = real
    await applyLastMessage(admin, conv, row)
    return { message: row, replaced_id: id, warnings, conversation: conv }
  }
  if (updErr) throw new Error(`sent update failed: ${updErr.code}`)

  const updated = await applyLastMessage(admin, conv, row)
  return { message: row, warnings, conversation: updated }
}

export async function sendText({ admin, tokens, conv, clientId, text }) {
  requireShopee(conv)
  const body = typeof text === 'string' ? text.trim() : ''
  if (!body) throw new HttpError(400, 'text required')
  if ([...body].length > MAX_TEXT) throw new HttpError(400, `Message exceeds ${MAX_TEXT} characters`, { code: 'too_long' })
  return deliver({ admin, tokens, conv, clientId, messageType: 'text', content: { text: body }, text: body })
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/jpg'])

export async function sendImage({ admin, tokens, conv, clientId, file }) {
  requireShopee(conv)
  if (!file?.data?.length) throw new HttpError(400, 'image file required')
  if (!IMAGE_TYPES.has(file.contentType)) throw new HttpError(400, 'Only JPG, PNG or GIF images', { code: 'bad_type' })

  const auth = await shopAuth(tokens, conv.shop_id)
  const uploaded = await uploadImage(auth, file)
  const url = uploaded.url ?? uploaded.image_url
  if (!url) throw new HttpError(502, 'Upload returned no url', { code: 'empty_upload' })

  return deliver({
    admin,
    tokens,
    conv,
    clientId,
    messageType: 'image',
    content: { image_url: url, url, thumb_url: uploaded.thumbnail ?? uploaded.thumb_url ?? url },
  })
}

// ---------- read ----------

export async function markRead({ admin, tokens, conv }) {
  requireShopee(conv)
  if (isPending(conv)) return { ok: true, last_read_message_id: null }
  const { data: lastBuyer } = await admin
    .from('messages')
    .select('message_id')
    .eq('conversation_uuid', conv.id)
    .eq('from_role', 'buyer')
    .not('message_id', 'like', 'local:%')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const auth = await shopAuth(tokens, conv.shop_id)
  let lastId = lastBuyer?.message_id
  if (!lastId) lastId = (await getOneConversation(auth, conv.conversation_id))?.latest_message_id
  if (lastId) await readConversation(auth, { conversation_id: conv.conversation_id, last_read_message_id: lastId })

  if (conv.unread_count !== 0) {
    const { error } = await admin.from('conversations').update({ unread_count: 0 }).eq('id', conv.id)
    if (error) throw new Error(`unread reset failed: ${error.code}`)
  }
  return { ok: true, last_read_message_id: lastId ?? null }
}


// ---------- open a buyer's chat from an order (MyStore Hub "Chat" button) ----------

// How far back to look on Shopee for an existing chat that sync hasn't stored yet.
const FIND_MAX_PAGES = 20 // 25 per page → the newest 500 chats of the shop
const FIND_BUDGET_MS = 25_000

async function requireShopeeShop(admin, shopId) {
  if (!shopId) throw new HttpError(400, 'shop_id required')
  const { data, error } = await admin
    .from('shops')
    .select('shop_id')
    .eq('platform', 'shopee')
    .eq('shop_id', String(shopId))
    .eq('active', true)
    .maybeSingle()
  if (error) throw new Error(`shop lookup failed: ${error.code}`)
  if (!data) throw new HttpError(404, 'This shop is not connected to Buyerdesk', { code: 'unknown_shop' })
}

async function storedConversation(admin, shopId, { buyerId, buyerName }) {
  const newest = (col, val) =>
    admin
      .from('conversations')
      .select(CONVERSATION_COLS)
      .eq('platform', 'shopee')
      .eq('shop_id', String(shopId))
      .eq(col, val)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()
  for (const [col, val] of [['buyer_id', buyerId], ['buyer_name', buyerName]]) {
    if (!val) continue
    const { data, error } = await newest(col, val)
    if (error) throw new Error(`conversation lookup failed: ${error.code}`)
    if (data) return data
  }
  return null
}

async function saveConversation(admin, row) {
  const { data, error } = await admin
    .from('conversations')
    .upsert(row, { onConflict: 'platform,shop_id,conversation_id' })
    .select(CONVERSATION_COLS)
    .single()
  if (error) throw new Error(`conversation upsert failed: ${error.code}`)
  return data
}

/** Walks the shop's chat list on Shopee (newest first) looking for this buyer. */
async function findOnShopee(auth, { buyerId, buyerName }) {
  const started = Date.now()
  let cursor = null
  for (let page = 0; page < FIND_MAX_PAGES && Date.now() - started < FIND_BUDGET_MS; page++) {
    const r = await getConversationList(auth, {
      direction: 'older',
      type: 'all',
      page_size: 25,
      next_timestamp_nano: cursor ?? nowNano(),
    })
    const hit = (r.conversations ?? []).find((c) =>
      buyerId ? c?.to_id != null && String(c.to_id) === String(buyerId) : buyerName && c?.to_name === buyerName,
    )
    if (hit) return hit
    const next = r.page_result?.next_cursor?.next_message_time_nano
    if (!r.page_result?.more || !next || String(next) === String(cursor)) break
    cursor = next
  }
  return null
}

/**
 * body { shop_id, buyer_id?, buyer_name?, order_sn? }
 * → { conversation_uuid } of the stored chat, one found on Shopee and stored now, or a
 *   new pending chat (see PENDING_PREFIX); { conversation_uuid: null } only when the
 *   buyer's Shopee ID can't be found.
 */
export async function openBuyer({ admin, tokens, shopId, buyerId, buyerName, orderSn }) {
  await requireShopeeShop(admin, shopId)
  let id = buyerId ? String(buyerId) : null
  let name = buyerName || null

  const stored = await storedConversation(admin, shopId, { buyerId: id, buyerName: name })
  if (stored) return { conversation_uuid: stored.id }

  const auth = await shopAuth(tokens, shopId)
  if (!id && orderSn) {
    try {
      const buyer = await getOrderBuyer(auth, orderSn)
      if (buyer?.buyer_user_id) id = buyer.buyer_user_id
      if (buyer?.buyer_username) name = buyer.buyer_username
    } catch (err) {
      console.warn('[open_buyer] order lookup failed:', err?.code ?? 'error')
    }
    if (id) {
      const again = await storedConversation(admin, shopId, { buyerId: id })
      if (again) return { conversation_uuid: again.id }
    }
  }
  if (!id && !name) throw new HttpError(400, 'buyer_id or buyer_name required')

  const hit = await findOnShopee(auth, { buyerId: id, buyerName: name })
  if (hit) {
    const conv = await saveConversation(admin, mapConversation(hit, shopId))
    return { conversation_uuid: conv.id }
  }
  if (!id) return { conversation_uuid: null, buyer_id: null, buyer_name: name }

  // No chat on Shopee yet: open an empty one that the first send turns real.
  const conv = await saveConversation(admin, {
    platform: 'shopee',
    shop_id: String(shopId),
    conversation_id: `${PENDING_PREFIX}${id}`,
    buyer_id: id,
    buyer_name: name,
  })
  return { conversation_uuid: conv.id, pending: true }
}
