import { supabase } from '@/lib/supabase'

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.detail || body?.error || `Request failed (${status})`)
    this.status = status
    this.body = body
  }
}

/**
 * Calls a Vercel function in /api with the user's Supabase JWT.
 * body: plain object (sent as JSON) or FormData (sent as multipart).
 */
export async function callApi(fn, action, body = {}) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const isForm = body instanceof FormData
  const res = await fetch(`/api/${fn}?action=${encodeURIComponent(action)}`, {
    method: 'POST',
    headers: {
      ...(isForm ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: isForm ? body : JSON.stringify(body),
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON (e.g. `vite` dev server has no /api) */
  }
  if (!res.ok) throw new ApiError(res.status, json)
  return json
}

export const chatApi = {
  sync: (full = false) => callApi('chat', 'sync', { full }),
  messages: (conversationUuid, beforeMessageId) =>
    callApi('chat', 'messages', {
      conversation_uuid: conversationUuid,
      ...(beforeMessageId ? { before_message_id: beforeMessageId } : {}),
    }),
  send: (conversationUuid, text, clientId) =>
    callApi('chat', 'send', { conversation_uuid: conversationUuid, text, client_id: clientId }),
  upload: (conversationUuid, file, clientId) => {
    const form = new FormData()
    form.append('conversation_uuid', conversationUuid)
    form.append('client_id', clientId)
    form.append('file', file, file.name || 'image.jpg')
    return callApi('chat', 'upload', form)
  },
  markRead: (conversationUuid) => callApi('chat', 'read', { conversation_uuid: conversationUuid }),
  // MyStore Hub order "Chat" link: finds (or looks up on Shopee) this buyer's chat.
  openBuyer: ({ shopId, buyerId, buyerName, orderSn }) =>
    callApi('chat', 'open_buyer', { shop_id: shopId, buyer_id: buyerId, buyer_name: buyerName, order_sn: orderSn }),
  // First message to a buyer who has never chatted; Shopee creates the chat.
  start: ({ shopId, buyerId, buyerName, text }) =>
    callApi('chat', 'start', { shop_id: shopId, buyer_id: buyerId, buyer_name: buyerName, text }),
}

export const integrationsApi = {
  buyerOrders: (conversationUuid) => callApi('integrations', 'buyer_orders', { conversation_uuid: conversationUuid }),
}

// Conversation page: send an order / product / voucher card, and the pickers' lists.
export const cardsApi = {
  send: (conversationUuid, card, clientId) =>
    callApi('chat', 'send_card', { conversation_uuid: conversationUuid, client_id: clientId, ...card }),
  products: (conversationUuid, query) => callApi('chat', 'products', { conversation_uuid: conversationUuid, query }),
  vouchers: (conversationUuid) => callApi('chat', 'vouchers', { conversation_uuid: conversationUuid }),
}
