import { json } from './http.js'
import { readRawBody } from './body.js'
import { parseJsonSafe } from './json.js'
import { getSupabaseAdmin } from './supabaseAdmin.js'
import { createTokenCache } from './mystorehub.js'
import { CONVERSATION_COLS, MESSAGE_COLS, applyLastMessage } from './db.js'
import { getOneConversation, isFromShop, mapConversation, mapMessage, parseContent, verifyPushSignature } from './shopee.js'
import { notifyNewMessage } from './notify.js'
import { claimPlaceholder } from './shopeeChat.js'

// Shopee push: only code 10 (Webchat) is handled. Must answer 200 fast
// (target < 2 s); the only outbound API call allowed is get_one_conversation
// for a conversation we have never seen, and that is time-boxed.

const WEBCHAT_CODE = 10
const NEW_CONVERSATION_BUDGET_MS = 1500

/** The callback URL as Shopee called it (must match the URL registered in the console). */
export function callbackUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim()
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
  return `${proto}://${host}${req.url}`
}

/** Pull the chat message out of a code-10 payload (shape differs slightly by version). */
function extractMessage(body) {
  const d = body?.data
  const candidates = [d?.content, d?.message, d]
  for (const c of candidates) {
    const obj = typeof c === 'string' ? safeParse(c) : c
    if (obj && typeof obj === 'object' && obj.message_id != null) return obj
  }
  return null
}

function safeParse(s) {
  try {
    return parseJsonSafe(s)
  } catch {
    return null
  }
}

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'budget' })), ms))])

async function ensureConversation(admin, { shopId, msg }) {
  const conversationId = String(msg.conversation_id)
  const { data: existing, error } = await admin
    .from('conversations')
    .select(CONVERSATION_COLS)
    .eq('platform', 'shopee')
    .eq('shop_id', shopId)
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) throw new Error(`conversation lookup failed: ${error.code}`)
  if (existing) return existing

  // Unknown conversation. Start from what the push tells us…
  const fromShop = isFromShop(msg, shopId)
  const pushBuyerId = String((fromShop ? msg.to_id : msg.from_id) ?? '') || null

  // A buyer opened from MyStore Hub before chatting has a placeholder row: claim it.
  try {
    const claimedId = await claimPlaceholder(admin, { shopId, buyerId: pushBuyerId, conversationId })
    if (claimedId) {
      const { data: claimed } = await admin.from('conversations').select(CONVERSATION_COLS).eq('id', claimedId).maybeSingle()
      if (claimed) return claimed
    }
  } catch (err) {
    console.warn('[webhook] placeholder claim skipped:', String(err?.message ?? err).slice(0, 100))
  }

  const row = {
    platform: 'shopee',
    shop_id: shopId,
    conversation_id: conversationId,
    buyer_id: pushBuyerId,
    buyer_name: (fromShop ? msg.to_user_name : msg.from_user_name) ?? null,
  }
  // …and enrich with get_one_conversation (avatar, canonical buyer id) within budget.
  try {
    const tokens = createTokenCache()
    const one = await withTimeout(
      tokens
        .get('shopee', shopId, { timeoutMs: NEW_CONVERSATION_BUDGET_MS })
        .then(({ access_token }) =>
          getOneConversation({ shopId, accessToken: access_token }, conversationId, { timeoutMs: NEW_CONVERSATION_BUDGET_MS }),
        ),
      NEW_CONVERSATION_BUDGET_MS,
    )
    const mapped = mapConversation(one, shopId)
    if (mapped.buyer_id) row.buyer_id = mapped.buyer_id
    if (mapped.buyer_name) row.buyer_name = mapped.buyer_name
    if (mapped.buyer_avatar) row.buyer_avatar = mapped.buyer_avatar
  } catch (err) {
    console.warn('[webhook] get_one_conversation skipped:', err?.code ?? err?.status ?? 'error')
  }

  const { data: created, error: upErr } = await admin
    .from('conversations')
    .upsert(row, { onConflict: 'platform,shop_id,conversation_id' })
    .select(CONVERSATION_COLS)
    .single()
  if (upErr) throw new Error(`conversation create failed: ${upErr.code}`) // 23503 = shop not in `shops`
  return created
}

/**
 * Our own send flow inserts a 'sending' row before calling Shopee; Shopee then
 * pushes the same message back. Adopt that row instead of inserting a twin.
 */
async function adoptSendingRow(admin, conv, row) {
  let q = admin
    .from('messages')
    .select('id')
    .eq('conversation_uuid', conv.id)
    .eq('status', 'sending')
    .eq('from_role', 'seller')
    .eq('message_type', row.message_type)
    .gte('created_at', new Date(Date.now() - 2 * 60 * 1000).toISOString())
  if (row.message_type === 'text') q = q.eq('text', row.text ?? '')
  const { data } = await q.order('created_at', { ascending: true }).limit(1).maybeSingle()
  if (!data) return null
  const { data: updated, error } = await admin
    .from('messages')
    .update({ message_id: row.message_id, status: 'sent', created_at: row.created_at })
    .eq('id', data.id)
    .select(MESSAGE_COLS)
    .maybeSingle()
  return error ? null : updated
}

export async function handleShopeePush(req, res) {
  const raw = await readRawBody(req)
  if (raw.length === 0) return json(res, 200, { ok: true }) // URL verification / empty ping

  let body = null
  try {
    body = parseJsonSafe(raw.toString('utf8'))
  } catch {
    /* handled below */
  }

  // Verification ping (no push code / no data): nothing to process.
  if (body && (body.code == null || Number(body.code) === 0) && body.data == null) {
    return json(res, 200, { ok: true })
  }

  if (req._rawBodyInexact) {
    // Stream was already consumed and only a parsed object is left: the bytes
    // Shopee signed are gone, so the signature can't be checked.
    console.warn('[webhook] raw body unavailable')
    return json(res, 401, { error: 'Raw body unavailable' })
  }
  if (!verifyPushSignature(callbackUrl(req), raw, req.headers.authorization)) {
    console.warn('[webhook] bad signature')
    return json(res, 401, { error: 'Invalid signature' })
  }
  if (!body) return json(res, 400, { error: 'Invalid JSON' })
  if (Number(body.code) !== WEBCHAT_CODE) return json(res, 200, { ok: true, ignored: `code ${body.code}` })

  const msg = extractMessage(body)
  if (!msg || msg.conversation_id == null) return json(res, 200, { ok: true, ignored: 'no message' })
  msg.content = parseContent(msg.content)

  const shopId = String(body.shop_id ?? msg.to_shop_id ?? msg.from_shop_id ?? '')
  if (!shopId) return json(res, 200, { ok: true, ignored: 'no shop_id' })

  const admin = getSupabaseAdmin()
  const conv = await ensureConversation(admin, { shopId, msg })
  const row = mapMessage(msg, { conversationUuid: conv.id, shopId, buyerId: conv.buyer_id })
  // Spec: from_id == shop_id → seller (Seller Centre sends are pushed too).
  if (isFromShop(msg, shopId)) row.from_role = 'seller'

  if (row.from_role === 'seller') {
    const adopted = await adoptSendingRow(admin, conv, row)
    if (adopted) {
      await applyLastMessage(admin, conv, adopted)
      return json(res, 200, { ok: true, adopted: true })
    }
  }

  const { data: inserted, error } = await admin
    .from('messages')
    .upsert(row, { onConflict: 'platform,message_id', ignoreDuplicates: true })
    .select(MESSAGE_COLS)
  if (error) throw new Error(`message upsert failed: ${error.code}`)
  if (!inserted?.length) return json(res, 200, { ok: true, duplicate: true })

  const message = inserted[0]
  const updated = await applyLastMessage(admin, conv, message, { bumpUnread: message.from_role === 'buyer' })

  if (message.from_role === 'buyer') {
    try {
      await notifyNewMessage(updated, message)
    } catch (err) {
      console.error('[webhook] notify failed:', String(err?.message ?? err).slice(0, 100))
    }
  }
  return json(res, 200, { ok: true })
}
