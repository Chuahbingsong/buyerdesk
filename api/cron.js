import { dispatch, json, notImplemented } from './_lib/http.js'
import { requireCron } from './_lib/auth.js'
import { notifyUnreplied } from './_lib/notify.js'
import { runStoreAlerts, runMorningSummaryOnly } from './_lib/storeAlerts.js'

// /api/cron?action=… — called with "Authorization: Bearer <CRON_SECRET>" (Vercel Cron
// sends this by itself) or "?secret=<CRON_SECRET>".
// `morning_summary` runs once a day from Vercel Cron (vercel.json). `unreplied` and
// `store_alerts` need a frequent scheduler (Vercel Hobby cron is once a day max), so
// they only run if you call them yourself (see docs/SETUP.md).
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
  // Morning summary only, once a day at 8 AM Malaysia time from Vercel Cron.
  morning_summary: {
    methods: ['GET', 'POST'],
    handler: async (req, res) => json(res, 200, await runMorningSummaryOnly()),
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
