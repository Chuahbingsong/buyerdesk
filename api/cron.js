import { dispatch, json, notImplemented } from './_lib/http.js'
import { requireCron } from './_lib/auth.js'
import { notifyUnreplied } from './_lib/notify.js'

// /api/cron?action=… — called by a scheduler with "Authorization: Bearer <CRON_SECRET>"
// or "?secret=<CRON_SECRET>". Vercel Hobby cron runs at most once a day, so
// `unreplied` is called every 5 minutes by an external scheduler (cron-job.org,
// see docs/SETUP.md).
const ACTIONS = {
  unreplied: {
    methods: ['GET', 'POST'],
    handler: async (req, res) => json(res, 200, await notifyUnreplied()),
  },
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
