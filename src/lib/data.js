import { supabase } from '@/lib/supabase'

// Explicit column lists — never select('*'). Keep these in sync with
// supabase/migrations when columns are added.
export const SHOP_COLUMNS = 'id, platform, shop_id, shop_name, region, active'
export const CONVERSATION_COLUMNS =
  'id, platform, shop_id, conversation_id, buyer_id, buyer_name, buyer_avatar, last_message_text, last_message_at, last_message_from, unread_count, pinned, archived'
export const MESSAGE_COLUMNS =
  'id, conversation_uuid, platform, message_id, from_role, message_type, text, content, status, created_at'
export const QUICK_REPLY_COLUMNS = 'id, group_name, title, body, lang, sort'

export const PAGE_SIZE = 50

// Values inside a PostgREST or() filter must be double-quoted when they contain
// reserved characters ( . : , ) — ISO timestamps do.
const q = (v) => `"${String(v).replace(/"/g, '\\"')}"`

/** Keyset filter for "rows strictly after cursor" in (ts desc, id desc) order. */
function keysetBefore(query, column, cursor) {
  if (!cursor) return query
  return query.or(`${column}.lt.${q(cursor.ts)},and(${column}.eq.${q(cursor.ts)},id.lt.${cursor.id})`)
}

const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

// ---------- shops ----------

export async function fetchShops() {
  const { data, error } = await supabase
    .from('shops')
    .select(SHOP_COLUMNS)
    .eq('active', true)
    .order('platform')
    .order('shop_name')
  if (error) throw error
  return data
}

// ---------- conversations ----------

/**
 * filter: { platform?: string, shopId?: string, tab: 'all'|'unread'|'unreplied', search?: string }
 * Conversations without any message yet (last_message_at null) are not listed.
 */
export async function fetchConversations(filter, cursor = null) {
  let query = supabase
    .from('conversations')
    .select(CONVERSATION_COLUMNS)
    .eq('archived', false)
    .not('last_message_at', 'is', null)

  if (filter.platform) query = query.eq('platform', filter.platform)
  if (filter.shopId) query = query.eq('shop_id', filter.shopId)
  if (filter.tab === 'unread') query = query.gt('unread_count', 0)
  if (filter.tab === 'unreplied') query = query.eq('last_message_from', 'buyer')
  if (filter.search?.trim()) query = query.ilike('buyer_name', `%${escapeLike(filter.search.trim())}%`)

  query = keysetBefore(query, 'last_message_at', cursor)

  const { data, error } = await query
    .order('last_message_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(PAGE_SIZE)
  if (error) throw error
  const last = data[data.length - 1]
  return {
    rows: data,
    nextCursor: data.length === PAGE_SIZE ? { ts: last.last_message_at, id: last.id } : null,
  }
}

/** Client-side mirror of fetchConversations' filter, used for realtime rows. */
export function conversationMatches(row, filter) {
  if (row.archived || !row.last_message_at) return false
  if (filter.platform && row.platform !== filter.platform) return false
  if (filter.shopId && row.shop_id !== filter.shopId) return false
  if (filter.tab === 'unread' && !(row.unread_count > 0)) return false
  if (filter.tab === 'unreplied' && row.last_message_from !== 'buyer') return false
  const s = filter.search?.trim().toLowerCase()
  if (s && !(row.buyer_name ?? '').toLowerCase().includes(s)) return false
  return true
}

export function compareConversations(a, b) {
  if (a.last_message_at !== b.last_message_at) return a.last_message_at < b.last_message_at ? 1 : -1
  return a.id < b.id ? 1 : -1
}

export async function fetchConversation(id) {
  const { data, error } = await supabase.from('conversations').select(CONVERSATION_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw error
  return data
}

/** Deep link lookup: (platform, shop_id, buyer_id) first, then buyer_name. */
export async function findConversationForBuyer({ platform, shopId, buyerId, buyerName }) {
  const base = () => {
    let query = supabase.from('conversations').select('id')
    if (platform) query = query.eq('platform', platform)
    if (shopId) query = query.eq('shop_id', shopId)
    return query
  }
  const newest = (query) =>
    query.order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()

  if (buyerId) {
    const { data, error } = await newest(base().eq('buyer_id', buyerId))
    if (error) throw error
    if (data) return data.id
  }
  if (buyerName) {
    const { data, error } = await newest(base().eq('buyer_name', buyerName))
    if (error) throw error
    if (data) return data.id
  }
  return null
}

// ---------- messages ----------

/** Newest PAGE_SIZE messages older than cursor, returned oldest-first for display. */
export async function fetchMessages(conversationUuid, cursor = null) {
  let query = supabase.from('messages').select(MESSAGE_COLUMNS).eq('conversation_uuid', conversationUuid)
  query = keysetBefore(query, 'created_at', cursor)
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(PAGE_SIZE)
  if (error) throw error
  const oldest = data[data.length - 1]
  return {
    rows: data.reverse(),
    olderCursor: data.length === PAGE_SIZE ? { ts: oldest.created_at, id: oldest.id } : null,
  }
}

// ---------- quick replies ----------

export async function fetchQuickReplies() {
  const { data, error } = await supabase
    .from('quick_replies')
    .select(QUICK_REPLY_COLUMNS)
    .order('group_name')
    .order('sort')
    .order('title')
  if (error) throw error
  return data
}

export async function saveQuickReply({ id, group_name, title, body, lang }) {
  const values = { group_name: group_name?.trim() || 'General', title: title.trim(), body, lang }
  const query = id
    ? supabase.from('quick_replies').update(values).eq('id', id)
    : supabase.from('quick_replies').insert(values)
  const { data, error } = await query.select(QUICK_REPLY_COLUMNS).single()
  if (error) throw error
  return data
}

export async function deleteQuickReply(id) {
  const { error } = await supabase.from('quick_replies').delete().eq('id', id)
  if (error) throw error
}

// ---------- alert settings (002_replies_alerts.sql) ----------

export const ALERT_SETTINGS_COLUMNS = 'unreplied_alert_enabled, unreplied_alert_minutes'
// Store alerts (003_store_alerts.sql), same app_settings row.
export const STORE_ALERT_COLUMNS =
  'low_stock_enabled, low_stock_threshold, morning_summary_enabled, morning_summary_hour, returns_enabled, bad_reviews_enabled, bad_review_max_stars'
export const STORE_ALERT_DEFAULTS = {
  low_stock_enabled: true,
  low_stock_threshold: 5,
  morning_summary_enabled: true,
  morning_summary_hour: 8,
  returns_enabled: true,
  bad_reviews_enabled: true,
  bad_review_max_stars: 3,
}

export async function fetchAlertSettings() {
  const { data, error } = await supabase.from('app_settings').select(ALERT_SETTINGS_COLUMNS).eq('id', 1).maybeSingle()
  if (error) throw error
  return data ?? { unreplied_alert_enabled: true, unreplied_alert_minutes: 15 }
}

export async function saveAlertSettings(patch) {
  const { data, error } = await supabase
    .from('app_settings')
    .upsert({ id: 1, ...patch }, { onConflict: 'id' })
    .select(ALERT_SETTINGS_COLUMNS)
    .single()
  if (error) throw error
  return data
}

export async function fetchStoreAlertSettings() {
  const { data, error } = await supabase.from('app_settings').select(STORE_ALERT_COLUMNS).eq('id', 1).maybeSingle()
  if (error) throw error
  return { ...STORE_ALERT_DEFAULTS, ...(data ?? {}) }
}

export async function saveStoreAlertSettings(patch) {
  const { data, error } = await supabase
    .from('app_settings')
    .upsert({ id: 1, ...patch }, { onConflict: 'id' })
    .select(STORE_ALERT_COLUMNS)
    .single()
  if (error) throw error
  return data
}
