import { listProducts, listVouchers, sendCard } from './_lib/chatCards.js'
import { HttpError, dispatch, json } from './_lib/http.js'
import { requireUser } from './_lib/auth.js'
import { parseMultipart, readJsonBody, readRawBody } from './_lib/body.js'
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js'
import { createTokenCache } from './_lib/mystorehub.js'
import { loadConversation } from './_lib/db.js'
import { backfillMessages, markRead, openBuyer, sendImage, sendText, startConversation, syncShopee } from './_lib/shopeeChat.js'

// Plain Vercel Node functions parse req.body lazily (only when accessed), so the
// upload action reads the raw multipart stream first and never touches req.body.
// JSON actions use readJsonBody, which works either way.

// /api/chat?action=sync|messages|send|read|upload|open_buyer|start — browser calls, user JWT required.
const ACTIONS = {
  // body { full?: boolean } — on app open (throttled client-side) and from the Refresh button. Never on an interval.
  sync: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const result = await syncShopee({ ...ctx, full: body.full === true })
      return json(res, 200, result)
    },
  },

  // body { conversation_uuid, before_message_id? } — history backfill from Shopee.
  messages: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const conv = await loadConversation(ctx.admin, body.conversation_uuid)
      const before = body.before_message_id ? String(body.before_message_id) : null
      return json(res, 200, await backfillMessages({ ...ctx, conv, before }))
    },
  },

  // body { conversation_uuid, text, client_id? }
  send: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const conv = await loadConversation(ctx.admin, body.conversation_uuid)
      return json(res, 200, await sendText({ ...ctx, conv, clientId: body.client_id, text: body.text }))
    },
  },

  // multipart: file, conversation_uuid, client_id?
  upload: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const type = req.headers['content-type'] || ''
      if (!type.startsWith('multipart/form-data')) throw new HttpError(415, 'multipart/form-data required')
      const { fields, files } = parseMultipart(await readRawBody(req), type)
      const file = files.find((f) => f.field === 'file') ?? files[0]
      const conv = await loadConversation(ctx.admin, fields.conversation_uuid)
      return json(res, 200, await sendImage({ ...ctx, conv, clientId: fields.client_id, file }))
    },
  },

  // body { shop_id, buyer_id?, buyer_name?, order_sn? } — MyStore Hub order "Chat" link.
  open_buyer: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const b = await readJsonBody(req)
      const result = await openBuyer({
        ...ctx,
        shopId: b.shop_id ? String(b.shop_id) : null,
        buyerId: b.buyer_id ? String(b.buyer_id) : null,
        buyerName: b.buyer_name ? String(b.buyer_name) : null,
        orderSn: b.order_sn ? String(b.order_sn) : null,
      })
      return json(res, 200, result)
    },
  },

  // body { shop_id, buyer_id, buyer_name?, text } — first message to a buyer with no chat yet.
  start: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const b = await readJsonBody(req)
      const result = await startConversation({
        ...ctx,
        shopId: b.shop_id ? String(b.shop_id) : null,
        buyerId: b.buyer_id ? String(b.buyer_id) : null,
        buyerName: b.buyer_name ? String(b.buyer_name) : null,
        text: b.text,
      })
      return json(res, 200, result)
    },
  },

  // body { conversation_uuid }
  read: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const conv = await loadConversation(ctx.admin, body.conversation_uuid)
      return json(res, 200, await markRead({ ...ctx, conv }))
    },
  },

  // Conversation page pickers (send_card|products|vouchers).
  // body { conversation_uuid, client_id?, kind: 'order'|'item'|'voucher', order_sn?, item_id?, voucher_id?, voucher_code?, display? }
  send_card: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const conv = await loadConversation(ctx.admin, body.conversation_uuid)
      return json(res, 200, await sendCard({ ...ctx, conv, clientId: body.client_id, body }))
    },
  },

  // body { conversation_uuid, query? } — this shop's products (MyStore Hub catalogue).
  products: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const conv = await loadConversation(ctx.admin, body.conversation_uuid)
      return json(res, 200, await listProducts({ conv, query: body.query }))
    },
  },

  // body { conversation_uuid } — this shop's live and upcoming vouchers (Shopee).
  vouchers: {
    methods: ['POST'],
    handler: async (req, res, ctx) => {
      const body = await readJsonBody(req)
      const conv = await loadConversation(ctx.admin, body.conversation_uuid)
      return json(res, 200, await listVouchers({ ...ctx, conv }))
    },
  },
}

export default async function handler(req, res) {
  const user = await requireUser(req, res)
  if (!user) return
  // Tokens are cached for this invocation only.
  return dispatch(req, res, ACTIONS, { user, admin: getSupabaseAdmin(), tokens: createTokenCache() })
}
