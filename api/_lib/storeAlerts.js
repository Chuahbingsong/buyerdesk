import { getSupabaseAdmin } from './supabaseAdmin.js'
import { getMshDb, mshConfigured, mshOrigin, selectAll } from './mshDb.js'
import { createTokenCache } from './mystorehub.js'
import { loadSubscriptions, sendToSubscriptions } from './push.js'
import { syncShopee } from './shopeeChat.js'
import { shopeeGet, tiktokContext, tiktokCall, lazadaContext, lazadaGet } from './storeApis.js'
import { RAW_STATUS_MAP_BY_PLATFORM, STATUS, statusKeyFor, isNewOrderStatusKey } from './mshOrderStatus.js'

// Store alerts, sent by Buyerdesk (moved here from MyStore Hub):
//   - low stock        Shopee from MyStore Hub's products table; Lazada + TikTok
//                      stock read by Buyerdesk once an hour into stock_levels
//   - returns/refunds  Shopee + Lazada from MyStore Hub's orders table,
//                      TikTok from its Return/Refund API
//   - bad reviews      Shopee only (Lazada/TikTok review APIs aren't in the apps' permissions)
//   - morning summary  once a day: yesterday's orders + sales, orders to ship,
//                      unreplied Shopee chats (from Buyerdesk's own inbox)
// Each has an on/off switch in Settings → Notifications (app_settings row 1).
// MyStore Hub's database is only read; every "already announced" record is in
// Buyerdesk's own tables. Each step catches its own errors and reports them in
// the cron response, so one failing shop or API never stops the others.

const PLATFORM_LABELS = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok', website: 'Website' }
const KL_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export const DEFAULT_STORE_ALERT_SETTINGS = {
  low_stock_enabled: true,
  low_stock_threshold: 5,
  morning_summary_enabled: true,
  morning_summary_hour: 8,
  returns_enabled: true,
  bad_reviews_enabled: true,
  bad_review_max_stars: 3,
  last_summary_date: null,
}

const zh = (locale) => locale === 'zh-CN'
const storeLabel = (s) => `${PLATFORM_LABELS[s.platform] ?? s.platform} · ${s.shop_name || s.shop_id}`
const shorten = (text, n) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}
const msg = (err) => String(err?.message ?? err).slice(0, 200)
const klDate = (ms = Date.now()) => new Date(ms + KL_OFFSET_MS).toISOString().slice(0, 10)
const klHour = (ms = Date.now()) => new Date(ms + KL_OFFSET_MS).getUTCHours()

function mshLink(path) {
  const origin = mshOrigin()
  return origin ? `${origin}${path}` : '/'
}

/* --------------------------------- Shared --------------------------------- */

export async function loadStoreAlertSettings() {
  const { data, error } = await getSupabaseAdmin()
    .from('app_settings')
    .select(Object.keys(DEFAULT_STORE_ALERT_SETTINGS).join(', '))
    .eq('id', 1)
    .maybeSingle()
  if (error) throw new Error(`store alert settings lookup failed: ${error.code} (run 003_store_alerts.sql)`)
  const out = { ...DEFAULT_STORE_ALERT_SETTINGS }
  for (const k of Object.keys(out)) if (data?.[k] !== null && data?.[k] !== undefined) out[k] = data[k]
  return out
}

async function loadStores() {
  const { data, error } = await getMshDb()
    .from('stores')
    .select('id, platform, shop_id, shop_name, is_active, orders_hidden, ingest_source')
    .eq('is_active', true)
  if (error) throw new Error(`MyStore Hub stores: ${error.message}`)
  return data ?? []
}

async function loadShopStates() {
  const { data, error } = await getSupabaseAdmin().from('alert_shop_state').select('*')
  if (error) throw new Error(`alert_shop_state: ${error.code} (run 003_store_alerts.sql)`)
  return new Map((data ?? []).map((r) => [r.msh_store_id, r]))
}

async function saveShopState(store, patch, states) {
  const row = { msh_store_id: store.id, platform: store.platform, ...patch }
  const { error } = await getSupabaseAdmin().from('alert_shop_state').upsert(row, { onConflict: 'msh_store_id' })
  if (error) throw new Error(`save alert_shop_state: ${error.code}`)
  states.set(store.id, { ...(states.get(store.id) ?? {}), ...row })
}

/** Records refs as announced; returns the ones that weren't already (the ones to push). */
async function claimMarks(kind, refs) {
  if (refs.length === 0) return new Set()
  const won = new Set()
  for (let i = 0; i < refs.length; i += 500) {
    const { data, error } = await getSupabaseAdmin().rpc('claim_alert_marks', { p_kind: kind, p_refs: refs.slice(i, i + 500) })
    if (error) throw new Error(`claim ${kind}: ${error.code}`)
    for (const r of data ?? []) won.add(typeof r === 'string' ? r : r.claim_alert_marks)
  }
  return won
}

async function push(makePayload) {
  const subs = await loadSubscriptions()
  if (subs.length === 0) return { delivered: 0, failed: 0, skipped: 'no-devices' }
  const r = await sendToSubscriptions(subs, makePayload)
  return { delivered: r.delivered, failed: r.failed, ...(r.error ? { error: r.error } : {}) }
}

/* ------------------------- Lazada + TikTok stock read ------------------------ */

const STOCK_EVERY_MS = 60 * 60 * 1000
const LAZADA_PAGE = 50
const TIKTOK_PAGE = 100

function sumStock(values) {
  let total = 0
  let any = false
  for (const v of values) {
    const n = Number(v)
    if (Number.isFinite(n)) {
      total += n
      any = true
    }
  }
  return any ? total : null
}

async function lazadaStockPage(store, ctx, cursor) {
  const offset = Number(cursor) || 0
  const data = await lazadaGet(ctx, '/products/get', { filter: 'live', offset, limit: LAZADA_PAGE })
  const products = data.products ?? []
  const rows = products
    .filter((p) => p?.item_id != null)
    .map((p) => {
      const skus = (p.skus ?? []).filter((s) => !s.Status || String(s.Status).toLowerCase() === 'active')
      return {
        product_id: String(p.item_id),
        title: p.attributes?.name ?? null,
        stock: sumStock(skus.map((s) => s.Available ?? s.quantity)),
      }
    })
  const next = offset + products.length
  const total = Number(data.total_products ?? 0)
  const done = products.length < LAZADA_PAGE || (total > 0 && next >= total)
  return { rows, next: done ? null : String(next) }
}

async function tiktokStockPage(store, ctx, cursor) {
  const query = { page_size: String(TIKTOK_PAGE) }
  if (cursor) query.page_token = cursor
  const body = await tiktokCall(ctx, 'POST', '/product/202309/products/search', { query, body: { status: 'ACTIVATE' } })
  const rows = (body.data?.products ?? [])
    .filter((p) => p?.id != null)
    .map((p) => ({
      product_id: String(p.id),
      title: p.title ?? null,
      stock: sumStock((p.skus ?? []).flatMap((s) => (s.inventory ?? []).map((i) => i.quantity))),
    }))
  return { rows, next: body.data?.next_page_token || null }
}

/** Reads as many stock pages as fit before the deadline; carries on next run. */
async function readStock(store, states, tokens, deadline) {
  const state = states.get(store.id) ?? {}
  const due = state.stock_cursor || Date.now() - (Date.parse(state.stock_synced_at ?? 0) || 0) >= STOCK_EVERY_MS
  if (!due) return { skipped: 'not-due' }

  let cursor = state.stock_cursor || null
  const passStartedAt = cursor && state.stock_pass_started_at ? state.stock_pass_started_at : new Date().toISOString()
  if (!state.stock_cursor) cursor = null
  const admin = getSupabaseAdmin()
  let pages = 0
  let rows = 0
  try {
    const ctx = store.platform === 'lazada' ? await lazadaContext(store) : await tiktokContext(store, tokens)
    let finished = false
    while (Date.now() < deadline) {
      const page = store.platform === 'lazada' ? await lazadaStockPage(store, ctx, cursor) : await tiktokStockPage(store, ctx, cursor)
      if (page.rows.length) {
        const now = new Date().toISOString()
        const { error } = await admin.from('stock_levels').upsert(
          page.rows.map((r) => ({ ...r, msh_store_id: store.id, platform: store.platform, listed: true, synced_at: now })),
          { onConflict: 'msh_store_id,product_id' },
        )
        if (error) throw new Error(`stock_levels upsert: ${error.code}`)
      }
      pages += 1
      rows += page.rows.length
      cursor = page.next
      if (!cursor) {
        finished = true
        break
      }
      await saveShopState(store, { stock_cursor: cursor, stock_pass_started_at: passStartedAt }, states)
    }
    if (finished) {
      // Items not seen in this full pass are no longer listed.
      await admin
        .from('stock_levels')
        .update({ listed: false })
        .eq('msh_store_id', store.id)
        .eq('listed', true)
        .lt('synced_at', passStartedAt)
      await saveShopState(
        store,
        { stock_cursor: null, stock_pass_started_at: null, stock_synced_at: new Date().toISOString() },
        states,
      )
    }
    return { pages, rows, finished }
  } catch (err) {
    // Wait an hour before retrying a failing shop (e.g. a missing permission).
    await saveShopState(
      store,
      { stock_cursor: null, stock_pass_started_at: null, stock_synced_at: new Date().toISOString() },
      states,
    ).catch(() => {})
    return { pages, rows, error: msg(err) }
  }
}

/* -------------------------------- Low stock -------------------------------- */

const STALE_MS = 2 * DAY_MS // an item not refreshed for this long has left the listing

async function lowItems(store, threshold) {
  const since = new Date(Date.now() - STALE_MS).toISOString()
  if (store.platform === 'shopee') {
    const { data, error } = await getMshDb()
      .from('products')
      .select('id, title, stock')
      .eq('store_id', store.id)
      .eq('status', 'NORMAL')
      .lte('stock', threshold)
      .gte('synced_at', since)
      .order('stock', { ascending: true })
      .limit(1000)
    if (error) throw new Error(`MyStore Hub products: ${error.message}`)
    return (data ?? []).map((p) => ({ ref: `${store.id}:${p.id}`, title: p.title, stock: p.stock }))
  }
  const { data, error } = await getSupabaseAdmin()
    .from('stock_levels')
    .select('product_id, title, stock')
    .eq('msh_store_id', store.id)
    .eq('listed', true)
    .lte('stock', threshold)
    .gte('synced_at', since)
    .order('stock', { ascending: true })
    .limit(1000)
  if (error) throw new Error(`stock_levels: ${error.code}`)
  return (data ?? []).map((p) => ({ ref: `${store.id}:${p.product_id}`, title: p.title, stock: p.stock }))
}

/** One push per shop for items newly at or below the threshold; re-armed when restocked. */
async function lowStockAlerts(store, settings) {
  const threshold = Number(settings.low_stock_threshold)
  const items = await lowItems(store, threshold)
  const lowRefs = new Set(items.map((i) => i.ref))

  // Re-arm: marks for this shop whose item is no longer low (restocked or gone).
  const admin = getSupabaseAdmin()
  const { data: marks, error } = await admin
    .from('alert_marks')
    .select('ref')
    .eq('kind', 'low_stock')
    .like('ref', `${store.id}:%`)
  if (error) throw new Error(`alert_marks: ${error.code}`)
  const rearm = (marks ?? []).map((m) => m.ref).filter((r) => !lowRefs.has(r))
  for (let i = 0; i < rearm.length; i += 200) {
    await admin.from('alert_marks').delete().eq('kind', 'low_stock').in('ref', rearm.slice(i, i + 200))
  }

  if (!settings.low_stock_enabled || items.length === 0) return { low: items.length, sent: 0 }
  const won = await claimMarks('low_stock', items.map((i) => i.ref))
  const fresh = items.filter((i) => won.has(i.ref))
  if (fresh.length === 0) return { low: items.length, sent: 0 }

  const names = fresh.slice(0, 3).map((p) => `${shorten(p.title || '?', 28)} (${p.stock})`)
  const more = fresh.length - names.length
  const r = await push((locale) => ({
    title: zh(locale) ? `库存不足：${fresh.length} 个商品` : `Low stock: ${fresh.length} item${fresh.length === 1 ? '' : 's'}`,
    body: `${storeLabel(store)}\n${names.join(', ')}${more > 0 ? (zh(locale) ? `，另有 ${more} 个` : `, +${more} more`) : ''}`,
    url: mshLink('/products'),
    tag: `low-stock-${store.id}-${Date.now()}`,
  }))
  return { low: items.length, sent: fresh.length, ...r }
}

/* ----------------------------- Returns/refunds ----------------------------- */

// Shopee's TO_RETURN covers return-and-refund and refund-only (the order API
// doesn't say which). Lazada reports returns only. TikTok keeps the order's own
// status during a return, so it's read from the Return/Refund API instead.
const RETURN_STATUSES = {
  shopee: ['TO_RETURN'],
  lazada: ['returned', 'shipped_back', 'shipped_back_success', 'package_returned'],
}
const RETURN_ORDER_WINDOW_MS = 60 * DAY_MS
const TIKTOK_RETURN_LOOKBACK_S = 24 * 60 * 60

function returnPayload(store, orders, kind) {
  // kind: 'return' | 'refund' | 'mixed'
  const n = orders.length
  const one = n === 1
  const ids = orders.slice(0, 2).map((o) => o.order_no).join(', ')
  return (locale) => ({
    title: zh(locale)
      ? kind === 'refund'
        ? `${n} 个退款申请`
        : kind === 'return'
          ? `${n} 个退货申请`
          : `${n} 个退货/退款申请`
      : kind === 'refund'
        ? `${n} refund request${one ? '' : 's'}`
        : kind === 'return'
          ? `${n} return${one ? '' : 's'}`
          : `${n} return/refund request${one ? '' : 's'}`,
    body: `${storeLabel(store)}\n${ids}${n > 2 ? ' …' : ''}`,
    url:
      store.platform === 'tiktok' || one
        ? mshLink(`/orders?q=${encodeURIComponent(orders[0].order_no)}`)
        : mshLink('/orders?tab=returns'),
    tag: `return-${store.id}-${Date.now()}`,
    requireInteraction: true,
  })
}

async function returnAlerts(store, settings, states, tokens) {
  const state = states.get(store.id) ?? {}
  const seeding = !state.returns_seeded_at
  const quiet = seeding || !settings.returns_enabled || store.orders_hidden === true

  let found = [] // { ref, order_no, kind }
  if (RETURN_STATUSES[store.platform]) {
    const { data, error } = await getMshDb()
      .from('orders')
      .select('id, platform_order_id')
      .eq('store_id', store.id)
      .in('order_status', RETURN_STATUSES[store.platform])
      .gte('order_created_at', new Date(Date.now() - RETURN_ORDER_WINDOW_MS).toISOString())
      .limit(1000)
    if (error) throw new Error(`MyStore Hub orders: ${error.message}`)
    const kind = store.platform === 'shopee' ? 'mixed' : 'return'
    found = (data ?? []).map((o) => ({ ref: `${store.id}:${o.id}`, order_no: o.platform_order_id, kind }))
  } else if (store.platform === 'tiktok' && store.ingest_source !== 'bigseller') {
    const ctx = await tiktokContext(store, tokens)
    const body = await tiktokCall(ctx, 'POST', '/return_refund/202309/returns/search', {
      query: { page_size: '50', sort_field: 'create_time', sort_order: 'DESC' },
      body: { create_time_ge: Math.floor(Date.now() / 1000) - TIKTOK_RETURN_LOOKBACK_S },
    })
    const seen = new Set()
    for (const r of body.data?.return_orders ?? []) {
      const orderId = r?.order_id != null ? String(r.order_id) : null
      if (!orderId || seen.has(orderId)) continue // newest request per order decides the wording
      seen.add(orderId)
      found.push({ ref: `${store.id}:tt:${orderId}`, order_no: orderId, kind: r.return_type === 'REFUND' ? 'refund' : 'return' })
    }
  } else {
    return { skipped: 'platform' }
  }

  const won = await claimMarks('return', found.map((f) => f.ref))
  if (seeding) await saveShopState(store, { returns_seeded_at: new Date().toISOString() }, states)
  const fresh = found.filter((f) => won.has(f.ref))
  if (quiet || fresh.length === 0) return { found: found.length, sent: 0, ...(seeding ? { seeded: true } : {}) }

  const results = []
  for (const kind of ['mixed', 'return', 'refund']) {
    const group = fresh.filter((f) => f.kind === kind)
    if (group.length) results.push(await push(returnPayload(store, group, kind)))
  }
  return { found: found.length, sent: fresh.length, delivered: results.reduce((n, r) => n + (r.delivered ?? 0), 0) }
}

/* ------------------------------- Bad reviews ------------------------------- */

const REVIEW_EVERY_MS = 30 * 60 * 1000
const REVIEW_PAGES = 3

/** Shopee reviews at or below the star limit written since the last check. The first check only sets the start point. */
async function shopeeReviewAlerts(store, settings, states, tokens, deadline) {
  const state = states.get(store.id) ?? {}
  if (Date.now() - (Date.parse(state.review_checked_at ?? 0) || 0) < REVIEW_EVERY_MS) return { skipped: 'not-due' }
  if (!settings.bad_reviews_enabled) return { skipped: 'off' }

  const watermarkMs = state.review_watermark ? Date.parse(state.review_watermark) : null
  try {
    const comments = []
    let cursor = ''
    for (let page = 0; page < REVIEW_PAGES && Date.now() < deadline; page += 1) {
      const r = await shopeeGet(store, '/api/v2/product/get_comment', { cursor, page_size: 100 }, tokens)
      const list = r.item_comment_list ?? []
      comments.push(...list)
      cursor = r.next_cursor ?? ''
      const oldest = Math.min(...list.map((c) => Number(c.create_time) * 1000).filter(Number.isFinite))
      if (!r.more || !cursor || watermarkMs === null || (Number.isFinite(oldest) && oldest <= watermarkMs)) break
    }
    const newest = Math.max(0, ...comments.map((c) => Number(c.create_time) * 1000).filter(Number.isFinite))
    await saveShopState(
      store,
      {
        review_checked_at: new Date().toISOString(),
        review_watermark: new Date(Math.max(newest, watermarkMs ?? Date.now())).toISOString(),
      },
      states,
    )
    if (watermarkMs === null) return { seeded: true }

    const maxStars = Number(settings.bad_review_max_stars)
    const bad = comments.filter(
      (c) => Number(c.create_time) * 1000 > watermarkMs && Number(c.rating_star) > 0 && Number(c.rating_star) <= maxStars,
    )
    if (bad.length === 0) return { sent: 0 }

    const first = bad[0]
    const n = Number(first.rating_star)
    const stars = '★'.repeat(n) + '☆'.repeat(5 - n)
    const r = await push((locale) => ({
      title:
        bad.length === 1
          ? zh(locale)
            ? `差评 ${stars}`
            : `Bad review ${stars}`
          : zh(locale)
            ? `${bad.length} 条差评`
            : `${bad.length} bad reviews`,
      body: `${storeLabel(store)}\n${shorten(first.comment || (zh(locale) ? '（无文字）' : '(no text)'), 90)}${first.order_sn ? ` · ${first.order_sn}` : ''}`,
      url: first.order_sn ? mshLink(`/orders?q=${encodeURIComponent(first.order_sn)}`) : mshLink('/orders'),
      tag: `review-${store.id}-${Date.now()}`,
      requireInteraction: true,
    }))
    return { sent: bad.length, ...r }
  } catch (err) {
    // Record the attempt so a broken check doesn't retry every run.
    await saveShopState(store, { review_checked_at: new Date().toISOString() }, states).catch(() => {})
    return { error: msg(err) }
  }
}

/* ----------------------------- Morning summary ----------------------------- */

const TO_SHIP_KEYS = new Set([STATUS.UNPAID, STATUS.INVOICE_PENDING, STATUS.TO_PACK, STATUS.PACKED, STATUS.RETRY_SHIPMENT])
const TO_SHIP_RAW = [
  ...new Set(
    Object.values(RAW_STATUS_MAP_BY_PLATFORM).flatMap((map) =>
      Object.entries(map)
        .filter(([, key]) => TO_SHIP_KEYS.has(key))
        .map(([raw]) => raw),
    ),
  ),
]

/** Orders MyStore Hub's Orders page shows as New Orders or Packed (not yet handed over). */
async function countOrdersToShip(storeIds) {
  if (storeIds.length === 0) return 0
  const rows = await selectAll(
    () =>
      getMshDb()
        .from('orders')
        .select('id, platform, order_status, payment_method, lazada_cancel_state, tiktok_cancel_state')
        .in('store_id', storeIds)
        .in('order_status', TO_SHIP_RAW)
        .order('id'),
    'MyStore Hub orders to ship',
  )
  let n = 0
  for (const o of rows) {
    const key = statusKeyFor(o.platform, o.order_status, {
      lazadaCancelState: o.lazada_cancel_state,
      tiktokCancelState: o.tiktok_cancel_state,
    })
    if (key === STATUS.PACKED || key === STATUS.RETRY_SHIPMENT || isNewOrderStatusKey(key, o.payment_method)) n += 1
  }
  return n
}

/** Yesterday's (Malaysia date) orders and revenue, same rule as MyStore Hub's Dashboard. */
async function yesterdaySales(storeIds) {
  if (storeIds.length === 0) return { revenue: 0, orders: 0 }
  const yesterday = klDate(Date.now() - DAY_MS)
  const { data, error } = await getMshDb().rpc('todays_actionable_orders', { p_days: 2 })
  if (error) throw new Error(`todays_actionable_orders: ${error.message}`)
  const ids = new Set(storeIds)
  let revenue = 0
  let orders = 0
  for (const row of data ?? []) {
    if (String(row.day) !== yesterday || !ids.has(row.store_id)) continue
    revenue += Number(row.revenue) || 0
    orders += Number(row.order_count) || 0
  }
  return { revenue, orders }
}

/** Shopee chats whose newest message is the buyer's, from the last 3 days (Buyerdesk's own inbox). */
async function countUnreplied(tokens) {
  const admin = getSupabaseAdmin()
  try {
    await syncShopee({ admin, tokens, full: false })
  } catch (err) {
    console.error('[summary] chat sync failed, using stored data:', msg(err))
  }
  const { count, error } = await admin
    .from('conversations')
    .select('id', { count: 'exact', head: true })
    .eq('platform', 'shopee')
    .eq('archived', false)
    .eq('last_message_from', 'buyer')
    .gte('last_message_at', new Date(Date.now() - 3 * DAY_MS).toISOString())
  if (error) throw new Error(`count unreplied: ${error.code}`)
  return count ?? 0
}

const formatRm = (n) =>
  `RM ${Number(n || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export async function buildMorningSummary(stores, tokens) {
  const visible = stores.filter((s) => s.orders_hidden !== true)
  const ids = visible.map((s) => s.id)
  const [sales, toShip] = await Promise.all([yesterdaySales(ids), countOrdersToShip(ids)])
  let unreplied = null
  try {
    unreplied = await countUnreplied(tokens)
  } catch (err) {
    console.error('[summary] unreplied count failed:', msg(err))
  }
  return { ...sales, toShip, unreplied }
}

export function morningSummaryPayload(s, locale) {
  const z = zh(locale)
  const lines = z
    ? [`昨天：${s.orders} 单，${formatRm(s.revenue)}`, `待发货：${s.toShip} 单`]
    : [`Yesterday: ${s.orders} order${s.orders === 1 ? '' : 's'}, ${formatRm(s.revenue)}`, `To ship: ${s.toShip}`]
  if (s.unreplied !== null) lines.push(z ? `未回复 Shopee 聊天：${s.unreplied}` : `Unreplied Shopee chats: ${s.unreplied}`)
  return {
    title: z ? '早安，这是今天的概况' : 'Good morning, here’s your day',
    body: lines.join('\n'),
    url: '/',
    tag: `morning-summary-${klDate()}`,
  }
}

/** Settings → "Send morning summary now": builds and sends now, without using up today's. */
export async function sendTestMorningSummary() {
  if (!mshConfigured()) return { ok: false, error: 'MYSTOREHUB_SUPABASE_URL / MYSTOREHUB_SUPABASE_SERVICE_ROLE_KEY not configured' }
  const summary = await buildMorningSummary(await loadStores(), createTokenCache())
  const r = await push((locale) => morningSummaryPayload(summary, locale))
  return { ok: !r.error, summary, ...r }
}

/**
 * Once per Malaysia day, from the chosen hour until 4 hours later (a late run still sends that morning).
 * anyHour: the daily Vercel cron (runMorningSummaryOnly) fires once a day at a fixed time, so it skips the hour check.
 */
async function morningSummary(settings, stores, tokens, { anyHour = false } = {}) {
  if (!settings.morning_summary_enabled) return { skipped: 'off' }
  const today = klDate()
  const hour = klHour()
  const start = Number(settings.morning_summary_hour)
  if (!anyHour && (hour < start || hour >= start + 4)) return { skipped: 'not-time' }
  if (settings.last_summary_date === today) return { skipped: 'sent-today' }

  const { data: claimed, error } = await getSupabaseAdmin()
    .from('app_settings')
    .update({ last_summary_date: today })
    .eq('id', 1)
    .or(`last_summary_date.is.null,last_summary_date.neq.${today}`)
    .select('id')
  if (error) throw new Error(`claim summary day: ${error.code}`)
  if (!claimed?.length) return { skipped: 'sent-today' }

  const summary = await buildMorningSummary(stores, tokens)
  const r = await push((locale) => morningSummaryPayload(summary, locale))
  return { summary, ...r }
}

/* ---------------------------------- Run ---------------------------------- */

/**
 * Cron: /api/cron?action=morning_summary, once a day from Vercel Cron (vercel.json,
 * 00:00 UTC = 8 AM Malaysia time). Sends only the morning summary, still once per day.
 */
export async function runMorningSummaryOnly() {
  if (!mshConfigured()) return { skipped: 'mystorehub-db-not-configured' }
  const settings = await loadStoreAlertSettings()
  const out = {}
  await step(out, 'morning_summary', async () => morningSummary(settings, await loadStores(), createTokenCache(), { anyHour: true }))
  return out
}

async function step(out, key, fn) {
  try {
    out[key] = await fn()
  } catch (err) {
    console.error(`[store-alerts] ${key} failed:`, msg(err))
    out[key] = { error: msg(err) }
  }
}

/**
 * Cron: /api/cron?action=store_alerts, every 5–10 minutes (docs/SETUP.md).
 * Order: summary, returns, low stock (all quick), then the slower platform
 * reads (reviews, Lazada/TikTok stock) with whatever time is left.
 */
export async function runStoreAlerts({ budgetMs = 48_000 } = {}) {
  const deadline = Date.now() + budgetMs
  if (!mshConfigured()) return { skipped: 'mystorehub-db-not-configured' }
  const settings = await loadStoreAlertSettings()
  const [stores, states] = await Promise.all([loadStores(), loadShopStates()])
  const tokens = createTokenCache()
  const out = { stores: stores.length }

  await step(out, 'morning_summary', () => morningSummary(settings, stores, tokens))

  out.shops = {}
  for (const store of stores) out.shops[`${store.platform}:${store.shop_name || store.shop_id}`] = {}
  const shopOut = (s) => out.shops[`${s.platform}:${s.shop_name || s.shop_id}`]

  for (const s of stores) await step(shopOut(s), 'returns', () => returnAlerts(s, settings, states, tokens))
  for (const s of stores.filter((x) => ['shopee', 'lazada', 'tiktok'].includes(x.platform))) {
    await step(shopOut(s), 'low_stock', () => lowStockAlerts(s, settings))
  }
  for (const s of stores.filter((x) => x.platform === 'shopee')) {
    if (Date.now() >= deadline) break
    await step(shopOut(s), 'reviews', () => shopeeReviewAlerts(s, settings, states, tokens, deadline))
  }
  for (const s of stores.filter((x) => (x.platform === 'lazada' || x.platform === 'tiktok') && x.ingest_source !== 'bigseller')) {
    if (Date.now() >= deadline) break
    await step(shopOut(s), 'stock_read', () => readStock(s, states, tokens, deadline))
  }
  return out
}
