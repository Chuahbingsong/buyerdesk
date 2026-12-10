import { dispatch, notImplemented } from './_lib/http.js'
import { requireCron } from './_lib/auth.js'

// /api/cron?action=reconcile — invoked by Vercel Cron (GET, Bearer CRON_SECRET).
// Not scheduled yet: add a "crons" entry to vercel.json once implemented
// (Hobby plan: at most once per day).
const ACTIONS = {
  reconcile: {
    methods: ['GET', 'POST'],
    handler: (req, res) =>
      notImplemented(res, 'cron.reconcile', 'Catch missed webhooks: re-sync recently active conversations and fix unread counts.'),
  },
}

export default async function handler(req, res) {
  if (!requireCron(req, res)) return
  return dispatch(req, res, ACTIONS)
}
