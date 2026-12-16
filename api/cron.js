import { dispatch, json, notImplemented } from './_lib/http.js'
import { requireCron } from './_lib/auth.js'
import { notifyUnreplied } from './_lib/notify.js'
import { runStoreAlerts } from './_lib/storeAlerts.js'

// /api/cron?action=… — called by a scheduler with "Authorization: Bearer <CRON_SECRET>"
// or "?secret=<CRON_SECRET>". Vercel Hobby cron runs at most once a day, so
// `unreplied` (every 5 min) and `store_alerts` (every 10 min) are called by an external scheduler (cron-job.org,
// see docs/SETUP.md).
const ACTIONS = {
  unreplied: {
    methods: ['GET', 'POST'],
    handler: async (req, res) => json(res, 200, await notifyUnreplied()),
  },
  // Store alerts (low stock, returns/refunds, bad reviews, morning summary).
  // Every 10 minutes from the same external scheduler.
  store_alerts: {
    methods: ['GET', 'POST'],
    handler: async (req, res) => json(res, 200, await runStoreAlerts()),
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
