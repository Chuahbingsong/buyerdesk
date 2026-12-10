import { chatApi } from '@/lib/api'

// Conversation sync is pull-on-demand only: once on app open (at most every
// 60 s, across reloads) and from the Refresh button. Never on an interval —
// webhooks + realtime keep the inbox live in between.
const KEY = 'buyerdesk-last-sync'
const MIN_INTERVAL_MS = 60_000
let inflight = null

/** Resolves to the sync summary, or null when skipped by the throttle. */
export function runSync({ force = false, full = false } = {}) {
  if (inflight) return inflight
  const last = Number(localStorage.getItem(KEY) || 0)
  if (!force && Date.now() - last < MIN_INTERVAL_MS) return Promise.resolve(null)
  localStorage.setItem(KEY, String(Date.now()))
  inflight = chatApi.sync(full).finally(() => {
    inflight = null
  })
  return inflight
}
