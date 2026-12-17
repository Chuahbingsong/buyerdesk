import { HttpError } from './http.js'
import { messagePreview } from './shopee.js'

// Explicit column lists for server-side queries — never select('*').
export const CONVERSATION_COLS =
  'id, platform, shop_id, conversation_id, buyer_id, buyer_name, buyer_avatar, last_message_text, last_message_at, last_message_from, unread_count'
export const MESSAGE_COLS =
  'id, conversation_uuid, platform, message_id, from_role, message_type, text, content, status, created_at'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v) => typeof v === 'string' && UUID.test(v)

export async function loadConversation(admin, uuid) {
  if (!isUuid(uuid)) throw new HttpError(400, 'conversation_uuid required')
  const { data, error } = await admin.from('conversations').select(CONVERSATION_COLS).eq('id', uuid).maybeSingle()
  if (error) throw new Error(`conversation lookup failed: ${error.code}`)
  if (!data) throw new HttpError(404, 'Conversation not found')
  return data
}

/**
 * Moves conversation.last_message_* forward to `msg` if it is not older than
 * what is stored (webhooks can arrive out of order), and optionally bumps
 * unread_count. Read-then-write: a lost increment under concurrent pushes is
 * corrected by the next sync, which takes unread_count from Shopee.
 */
export async function applyLastMessage(admin, conv, msg, { bumpUnread = false } = {}) {
  const patch = {}
  const isNewest = !conv.last_message_at || Date.parse(msg.created_at) >= Date.parse(conv.last_message_at)
  if (isNewest) {
    patch.last_message_text = messagePreview(msg.message_type, msg.content)
    patch.last_message_at = msg.created_at
    patch.last_message_from = msg.from_role
  }
  if (bumpUnread) patch.unread_count = (conv.unread_count ?? 0) + 1
  // The seller answered (here, in Seller Centre or the Shopee app): the chat is
  // read on Shopee's side too, so clear the badge.
  else if (isNewest && msg.from_role === 'seller' && (conv.unread_count ?? 0) !== 0) patch.unread_count = 0
  if (Object.keys(patch).length === 0) return conv
  const { error } = await admin.from('conversations').update(patch).eq('id', conv.id)
  if (error) throw new Error(`conversation update failed: ${error.code}`)
  return { ...conv, ...patch }
}
