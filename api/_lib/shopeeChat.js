import crypto from 'crypto'
import { HttpError } from './http.js'
import { CONVERSATION_COLS, MESSAGE_COLS, applyLastMessage, isUuid } from './db.js'
import {
  getConversationList,
  getMessage,
  getOneConversation,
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

// ---------- placeholder conversations ----------
// A buyer who has never chatted has no Shopee conversation_id yet. Opening them
// from MyStore Hub creates a placeholder row (conversation_id 'new:<buyer_id>')
// so the chat page can open and send (send_message only needs to_id). The first
// real conversation_id seen for that buyer (send reply, webhook or sync) is
// written onto the placeholder, so the open chat page keeps its id.

export const PLACEHOLDER_PREFIX = 'new:'
export const isPlaceholder = (conv) => String(conv?.conversation_id ?? '').startsWith(PLACEHOLDER_PREFIX)

const REAL_FIELDS = ['buyer_name', 'buyer_avatar', 'last_message_text', 'last_message_at', 'last_message_from', 'unread_count']

/**
 * Turns the placeholder for (shop, buyer) into the real conversation. If a row
 * with the real id already exists, its messages move onto the placeholder and
 * it is dropped. Returns the placeholder's id, or null when there is none.
 */
export async function claimPlaceholder(admin, { shopId, buyerId, conversationId }) {
  if (!buyerId || !conversationId) return null
  const shop = String(shopId)
  const { data: ph, error } = await admin
    .from('conversations')
    .select('id')
    .eq('platform', 'shopee')
    .eq('shop_id', shop)
    .eq('conversation_id', `${PLACEHOLDER_PREFIX}${buyerId}`)
    .maybeSingle()
  if (error) throw new Error(`placeholder lookup failed: ${error.code}`)
  if (!ph) return null

  const patch = { conversation_id: String(conversationId) }
  const { data: real, error: realErr } = await admin
    .from('conversations')
    .select(CONVERSATION_COLS)
    .eq('platform', 'shopee')
    .eq('shop_id', shop)
    .eq('conversation_id', String(conversationId))
    .maybeSingle()
  if (realErr) throw new Error(`real conversation lookup failed: ${realErr.code}`)
  if (real) {
    for (const k of REAL_FIELDS) if (real[k] != null) patch[k] = real[k]
    const { error: moveErr } = await admin.from('messages').update({ conversation_uuid: ph.id }).eq('conversation_uuid', real.id)
    if (moveErr) throw new Error(`message move failed: ${moveErr.code}`)
    const { error: delErr } = await admin.from('conversations').delete().eq('id', real.id)
    if (delErr) throw new Error(`duplicate delete failed: ${delErr.code}`)
  }
  const { error: updErr } = await admin.from('conversations').update(patch).eq('id', ph.id)
  if (updErr) throw new Error(`placeholder claim failed: ${updErr.code}`)
  return ph.id
}

function requireShopee(conv) {
  if (conv.platform !== 'shopee') throw new HttpError(400, `Platform ${conv.platform} not supported yet`)
  if (!conv.buyer_id) throw new HttpError(409, 'Conversation has no buyer_id; run sync first')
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

  // Only write rows that actually changed: every write is a realtime event.
  const { data: existing, error: exErr } = await admin
    .from('conversations')
    .select('conversation_id, buyer_id, buyer_name, buyer_avatar, unread_count, last_message_text, last_message_at, last_message_from')
    .eq('platform', 'shopee')
    .eq('shop_id', String(shopId))
    .in('conversation_id', rows.map((r) => r.conversation_id))
  if (exErr) throw new Error(`existing lookup failed: ${exErr.code}`)
  const prev = new Map(existing.map((e) => [e.conversation_id, e]))

  // New conversations whose buyer was opened from MyStore Hub before chatting.
  const { data: placeholders } = await admin
    .from('conversations')
    .select('buyer_id')
    .eq('platform', 'shopee')
    .eq('shop_id', String(shopId))
    .like('conversation_id', `${PLACEHOLDER_PREFIX}%`)
  const waiting = new Set((placeholders ?? []).map((p) => p.buyer_id))
  for (const r of rows) {
    if (prev.has(r.conversation_id) || !waiting.has(r.buyer_id)) continue
    await claimPlaceholder(admin, { shopId, buyerId: r.buyer_id, conversationId: r.conversation_id })
    waiting.delete(r.buyer_id)
  }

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
  if (isPlaceholder(conv)) return { messages: [], next_offset: null, has_more: false }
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
async function deliver({ admin, tokens, conv, clientId, messageType, content, text }) {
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
    content,
    status: 'sending',
    created_at: new Date().toISOString(),
  }
  const { error: insErr } = await admin.from('messages').upsert(pending, { onConflict: 'id' })
  if (insErr) throw new Error(`pending insert failed: ${insErr.code}`)

  let sent
  try {
    const auth = await shopAuth(tokens, conv.shop_id)
    sent = await sendMessage(auth, { to_id: conv.buyer_id, message_type: messageType, content })
    if (!sent?.message_id) throw Object.assign(new Error('no message_id'), { name: 'ShopeeError', code: 'empty_message_id' })
  } catch (err) {
    const code = String(err?.code ?? err?.status ?? 'error')
    const { data: failed } = await admin
      .from('messages')
      .update({ status: 'failed', content: { ...content, send_error: code, send_error_detail: err?.publicMessage } })
      .eq('id', id)
      .select(MESSAGE_COLS)
      .maybeSingle()
    console.error('[send] failed:', conv.shop_id, code, err?.requestId ?? '')
    throw new HttpError(502, 'Send failed', { code, detail: err?.publicMessage, row: failed, warnings })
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
    return { message: row, replaced_id: id, warnings }
  }
  if (updErr) throw new Error(`sent update failed: ${updErr.code}`)

  await applyLastMessage(admin, conv, row)
  if (isPlaceholder(conv) && sent.conversation_id != null) {
    try {
      await claimPlaceholder(admin, { shopId: conv.shop_id, buyerId: conv.buyer_id, conversationId: sent.conversation_id })
    } catch (err) {
      // The webhook or the next sync claims it instead.
      console.warn('[send] placeholder claim skipped:', String(err?.message ?? err).slice(0, 100))
    }
  }
  return { message: row, warnings }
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
  if (isPlaceholder(conv)) return { ok: true, last_read_message_id: null }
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


// ---------- open from MyStore Hub ----------

const OPEN_SEARCH_PAGES = 12 // 300 newest conversations
const OPEN_SEARCH_BUDGET_MS = 8000

async function findByBuyer(admin, shopId, buyerId) {
  const { data, error } = await admin
    .from('conversations')
    .select(CONVERSATION_COLS)
    .eq('platform', 'shopee')
    .eq('shop_id', shopId)
    .eq('buyer_id', buyerId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(5)
  if (error) throw new Error(`buyer lookup failed: ${error.code}`)
  return { real: data.find((c) => !isPlaceholder(c)) ?? null, placeholder: data.find(isPlaceholder) ?? null }
}

/** Walks Shopee's conversation list (newest first) looking for this buyer. */
async function searchShopeeForBuyer(tokens, shopId, buyerId) {
  const auth = await shopAuth(tokens, shopId)
  const deadline = Date.now() + OPEN_SEARCH_BUDGET_MS
  let cursor = null
  for (let page = 0; page < OPEN_SEARCH_PAGES && Date.now() < deadline; page++) {
    const r = await getConversationList(auth, {
      direction: 'older',
      type: 'all',
      page_size: 25,
      next_timestamp_nano: cursor ?? nowNano(),
    })
    const hit = (r.conversations ?? []).find((c) => c?.to_id != null && String(c.to_id) === buyerId)
    if (hit) return mapConversation(hit, shopId)
    const next = r.page_result?.next_cursor?.next_message_time_nano
    if (!r.page_result?.more || !next || String(next) === String(cursor)) break
    cursor = next
  }
  return null
}

/**
 * Deep link from MyStore Hub's order page. Returns the conversation to open:
 * the stored one, one found further back in Shopee's list, or a placeholder
 * for a buyer who has never chatted (the first message starts the chat).
 */
export async function openBuyerChat({ admin, tokens, platform, shopId, buyerId, buyerName }) {
  if (platform !== 'shopee') throw new HttpError(400, `Platform ${platform} not supported yet`, { code: 'unsupported_platform' })
  const shop = String(shopId ?? '').trim()
  const buyer = String(buyerId ?? '').trim()
  if (!shop || !/^\d+$/.test(buyer)) throw new HttpError(400, 'shop_id and buyer_id required', { code: 'missing_params' })

  const { data: shopRow, error: shopErr } = await admin
    .from('shops')
    .select('shop_id')
    .eq('platform', 'shopee')
    .eq('shop_id', shop)
    .maybeSingle()
  if (shopErr) throw new Error(`shop lookup failed: ${shopErr.code}`)
  if (!shopRow) throw new HttpError(404, 'Shop not set up in Buyerdesk', { code: 'unknown_shop' })

  const { real, placeholder } = await findByBuyer(admin, shop, buyer)
  if (real) return { conversation_uuid: real.id, source: 'stored' }

  let found = null
  try {
    found = await searchShopeeForBuyer(tokens, shop, buyer)
  } catch (err) {
    console.warn('[open] shopee search skipped:', String(err?.code ?? err?.status ?? 'error'))
  }
  if (found) {
    if (placeholder) {
      const id = await claimPlaceholder(admin, { shopId: shop, buyerId: buyer, conversationId: found.conversation_id })
      const { error } = await admin.from('conversations').update(found).eq('id', id)
      if (error) throw new Error(`conversation update failed: ${error.code}`)
      return { conversation_uuid: id, source: 'shopee' }
    }
    const { data, error } = await admin
      .from('conversations')
      .upsert(found, { onConflict: 'platform,shop_id,conversation_id' })
      .select('id')
      .single()
    if (error) throw new Error(`conversation upsert failed: ${error.code}`)
    return { conversation_uuid: data.id, source: 'shopee' }
  }

  if (placeholder) return { conversation_uuid: placeholder.id, source: 'new' }
  const { data, error } = await admin
    .from('conversations')
    .upsert(
      {
        platform: 'shopee',
        shop_id: shop,
        conversation_id: `${PLACEHOLDER_PREFIX}${buyer}`,
        buyer_id: buyer,
        buyer_name: String(buyerName ?? '').trim() || null,
      },
      { onConflict: 'platform,shop_id,conversation_id' },
    )
    .select('id')
    .single()
  if (error) throw new Error(`placeholder create failed: ${error.code}`)
  return { conversation_uuid: data.id, source: 'new' }
}
