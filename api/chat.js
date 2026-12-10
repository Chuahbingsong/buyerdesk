import { dispatch, notImplemented } from './_lib/http.js'
import { requireUser } from './_lib/auth.js'

// /api/chat?action=sync|messages|send|read|upload — browser calls, user JWT required.
const ACTIONS = {
  sync: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'chat.sync', 'Pull recent conversations from each active shop (token via MyStore Hub get_token) and upsert into conversations.'),
  },
  messages: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'chat.messages', 'Backfill older messages for { conversation_uuid } from the platform when the DB runs out.'),
  },
  send: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'chat.send', 'Send { conversation_uuid, text } via platform API; insert message (status sent/failed); update conversation last_message_*.'),
  },
  read: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'chat.read', 'Mark { conversation_uuid } read on the platform and set unread_count = 0.'),
  },
  upload: {
    methods: ['POST'],
    handler: (req, res) =>
      notImplemented(res, 'chat.upload', 'Upload image to the platform CDN, then send an image message; store only the URL.'),
  },
}

export default async function handler(req, res) {
  const user = await requireUser(req, res)
  if (!user) return
  return dispatch(req, res, ACTIONS, { user })
}
