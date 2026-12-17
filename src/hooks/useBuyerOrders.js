import { useEffect, useSyncExternalStore } from 'react'
import { integrationsApi } from '@/lib/api'

// One shared store per page load, keyed by conversation id, so the order panel
// and the quick-reply picker read the same orders (one MyStore Hub call per chat).
// entry: { orders, loading, error, selected, promise }
const EMPTY = Object.freeze({ orders: null, loading: false, error: null, selected: null, promise: null })
const entries = new Map()
const listeners = new Set()

const subscribe = (fn) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const get = (id) => entries.get(id) ?? EMPTY
function patch(id, values) {
  entries.set(id, { ...get(id), ...values })
  listeners.forEach((fn) => fn())
}

/** Resolves to the buyer's orders (newest first); cached unless force. */
export function loadBuyerOrders(id, { force = false } = {}) {
  if (!id) return Promise.resolve([])
  const cur = get(id)
  if (!force && cur.orders) return Promise.resolve(cur.orders)
  if (!force && cur.promise) return cur.promise
  const promise = integrationsApi
    .buyerOrders(id)
    .then((r) => {
      const orders = Array.isArray(r?.orders) ? r.orders : []
      patch(id, { orders, loading: false, error: null, promise: null })
      return orders
    })
    .catch((error) => {
      patch(id, { loading: false, error, promise: null })
      throw error
    })
  patch(id, { loading: true, error: null, promise })
  return promise
}

export function selectBuyerOrder(id, orderNumber) {
  if (id) patch(id, { selected: orderNumber })
}

/** The order quick replies use: the one tapped in the panel, else the newest. */
export function pickOrder(orders, selected) {
  if (!orders?.length) return null
  return orders.find((o) => o.order_number === selected) ?? orders[0]
}

export function getBuyerOrder(id) {
  const e = get(id)
  return pickOrder(e.orders, e.selected)
}

export function useBuyerOrders(id, { autoLoad = true } = {}) {
  const entry = useSyncExternalStore(subscribe, () => get(id))
  useEffect(() => {
    if (autoLoad && id) loadBuyerOrders(id).catch(() => {})
  }, [autoLoad, id])
  return {
    ...entry,
    current: pickOrder(entry.orders, entry.selected),
    reload: () => loadBuyerOrders(id, { force: true }).catch(() => {}),
    select: (orderNumber) => selectBuyerOrder(id, orderNumber),
  }
}
