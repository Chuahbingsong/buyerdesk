// Browser half of web push: permission, PushManager subscription, and saving
// it through /api/integrations (the server sends with VAPID; no Firebase).
import i18n from '@/i18n'
import { callApi } from '@/lib/api'

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY

export function isPushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** iPhone/iPad only allow push for a Home Screen web app, never a Safari tab. */
export function isIosNeedsInstall() {
  if (typeof navigator === 'undefined') return false
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
  return ios && !standalone
}

function keyToBytes(base64) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
}

const registration = () => navigator.serviceWorker.ready

export async function getSubscription() {
  if (!isPushSupported()) return null
  return (await registration()).pushManager.getSubscription()
}

/** Call from a click. → { ok } or { ok: false, reason: 'unsupported'|'no-key'|'denied'|'error' } */
export async function enablePush() {
  if (!isPushSupported()) return { ok: false, reason: 'unsupported' }
  if (!VAPID_PUBLIC_KEY) return { ok: false, reason: 'no-key' }
  try {
    if ((await Notification.requestPermission()) !== 'granted') return { ok: false, reason: 'denied' }
    const reg = await registration()
    let sub = await reg.pushManager.getSubscription()
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(VAPID_PUBLIC_KEY) })
    const { keys } = sub.toJSON()
    try {
      await callApi('integrations', 'push_subscribe', {
        endpoint: sub.endpoint,
        p256dh: keys?.p256dh,
        auth: keys?.auth,
        locale: i18n.resolvedLanguage === 'zh-CN' ? 'zh-CN' : 'en',
        user_agent: navigator.userAgent,
      })
    } catch (err) {
      await sub.unsubscribe().catch(() => {})
      throw err
    }
    return { ok: true }
  } catch (err) {
    console.error('[push] enable failed', err)
    return { ok: false, reason: 'error' }
  }
}

export async function disablePush() {
  const sub = await getSubscription()
  if (!sub) return
  await callApi('integrations', 'push_unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
  await sub.unsubscribe().catch(() => {})
}

/** → { devices: [{ ok, statusCode, reason, removed, thisDevice }] } */
export async function sendTestPush() {
  const sub = await getSubscription()
  return callApi('integrations', 'push_test', { endpoint: sub?.endpoint ?? null })
}

/** Settings → "Send morning summary now" → { ok, summary, delivered, failed } */
export async function sendTestSummary() {
  return callApi('integrations', 'summary_test', {})
}
