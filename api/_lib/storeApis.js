import crypto from 'crypto'
import { signShopRequest } from './shopee.js'
import { parseJsonSafe } from './json.js'
import { getToken } from './mystorehub.js'
import { getMshDb } from './mshDb.js'

// Platform calls for the store alerts (stock, returns, reviews). Same platform
// apps as MyStore Hub. Tokens: Shopee and TikTok from MyStore Hub's get_token
// (it refreshes them); Lazada read from MyStore Hub's lazada_shops row, which
// MyStore Hub's own cron keeps fresh. Tokens are never logged or stored.

const errText = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)

/* --------------------------------- Shopee --------------------------------- */

const SHOPEE_HOST = 'https://partner.shopeemobile.com'

/** Signed shop-level GET, e.g. shopeeGet(store, '/api/v2/product/get_comment', {...}) → response object. */
export async function shopeeGet(store, path, query = {}, tokens) {
  const { access_token: accessToken } = tokens
    ? await tokens.get('shopee', store.shop_id)
    : await getToken('shopee', store.shop_id)
  const partnerId = String(process.env.SHOPEE_PARTNER_ID || '').trim()
  const timestamp = Math.floor(Date.now() / 1000)
  const params = new URLSearchParams({
    partner_id: partnerId,
    timestamp: String(timestamp),
    access_token: accessToken,
    shop_id: String(store.shop_id),
    sign: signShopRequest(path, timestamp, accessToken, store.shop_id),
  })
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') params.set(k, String(v))
  const res = await fetch(`${SHOPEE_HOST}${path}?${params}`, { signal: AbortSignal.timeout(10_000) })
  const text = await res.text()
  let body
  try {
    body = parseJsonSafe(text)
  } catch {
    throw new Error(`Shopee ${path}: HTTP ${res.status}, non-JSON body`)
  }
  if (!res.ok || body?.error) throw new Error(`Shopee ${path} failed (${body?.error || `HTTP ${res.status}`}: ${errText(body?.message)})`)
  return body?.response ?? {}
}

/* --------------------------------- TikTok --------------------------------- */

const TIKTOK_HOST = 'https://open-api.tiktokglobalshop.com'

function tiktokSign(path, params, bodyText, secret) {
  const keys = Object.keys(params).filter((k) => k !== 'sign' && k !== 'access_token').sort()
  const base = `${path}${keys.map((k) => `${k}${params[k]}`).join('')}${bodyText || ''}`
  return crypto.createHmac('sha256', secret).update(`${secret}${base}${secret}`).digest('hex').toLowerCase()
}

/** { shopCipher, accessToken } for a MyStore Hub stores row of platform 'tiktok'. */
export async function tiktokContext(store, tokens) {
  const { data, error } = await getMshDb()
    .from('tiktok_shops')
    .select('shop_cipher')
    .eq('shop_id', store.shop_id)
    .maybeSingle()
  if (error) throw new Error(`tiktok_shops lookup: ${error.message}`)
  if (!data?.shop_cipher) throw new Error(`no shop_cipher for TikTok shop ${store.shop_id}`)
  const { access_token: accessToken } = tokens
    ? await tokens.get('tiktok', store.shop_id)
    : await getToken('tiktok', store.shop_id)
  return { shopCipher: data.shop_cipher, accessToken }
}

export async function tiktokCall(ctx, method, path, { query = {}, body } = {}) {
  const key = String(process.env.TIKTOK_APP_KEY || '').trim()
  const secret = String(process.env.TIKTOK_APP_SECRET || '').trim()
  if (!key || !secret) throw new Error('TIKTOK_APP_KEY / TIKTOK_APP_SECRET not configured')
  const bodyText = body === undefined ? undefined : JSON.stringify(body)
  const params = { app_key: key, shop_cipher: ctx.shopCipher, timestamp: String(Math.floor(Date.now() / 1000)), ...query }
  const sign = tiktokSign(path, params, bodyText, secret)
  const res = await fetch(`${TIKTOK_HOST}${path}?${new URLSearchParams({ ...params, sign })}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-tts-access-token': ctx.accessToken },
    body: bodyText,
    signal: AbortSignal.timeout(15_000),
  })
  const text = await res.text()
  let json
  try {
    json = parseJsonSafe(text)
  } catch {
    throw new Error(`TikTok ${path}: HTTP ${res.status}, non-JSON body`)
  }
  if (!res.ok || Number(json?.code) !== 0) {
    throw new Error(`TikTok ${path} failed (code=${json?.code ?? res.status}: ${errText(json?.message)})`)
  }
  return json
}

/* --------------------------------- Lazada --------------------------------- */

const LAZADA_GATEWAYS = {
  MY: 'https://api.lazada.com.my/rest',
  SG: 'https://api.lazada.sg/rest',
  TH: 'https://api.lazada.co.th/rest',
  ID: 'https://api.lazada.co.id/rest',
  PH: 'https://api.lazada.com.ph/rest',
  VN: 'https://api.lazada.vn/rest',
}

/** { host, accessToken } for a MyStore Hub stores row of platform 'lazada'. */
export async function lazadaContext(store) {
  const db = getMshDb()
  const cols = 'seller_id, country, access_token, access_token_expires_at'
  let { data: shop, error } = await db.from('lazada_shops').select(cols).eq('store_id', store.id).maybeSingle()
  if (error) throw new Error(`lazada_shops lookup: ${error.message}`)
  if (!shop) {
    const r = await db.from('lazada_shops').select(cols).eq('seller_id', String(store.shop_id)).limit(1)
    if (r.error) throw new Error(`lazada_shops lookup: ${r.error.message}`)
    shop = r.data?.[0]
  }
  if (!shop?.access_token) throw new Error(`no Lazada token for shop ${store.shop_id}`)
  const expires = shop.access_token_expires_at ? Date.parse(shop.access_token_expires_at) : 0
  if (expires && expires < Date.now()) throw new Error('Lazada token expired (MyStore Hub refreshes it on its next sync)')
  const host = LAZADA_GATEWAYS[String(shop.country || 'MY').toUpperCase()]
  if (!host) throw new Error(`no Lazada gateway for country ${shop.country}`)
  return { host, accessToken: shop.access_token }
}

export async function lazadaGet(ctx, path, query = {}) {
  const key = String(process.env.LAZADA_APP_KEY || '').trim()
  const secret = String(process.env.LAZADA_APP_SECRET || '').trim()
  if (!key || !secret) throw new Error('LAZADA_APP_KEY / LAZADA_APP_SECRET not configured')
  const params = {
    app_key: key,
    access_token: ctx.accessToken,
    sign_method: 'sha256',
    timestamp: String(Date.now()),
    ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])),
  }
  const base = path + Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('')
  const sign = crypto.createHmac('sha256', secret).update(base).digest('hex').toUpperCase()
  const res = await fetch(`${ctx.host}${path}?${new URLSearchParams({ ...params, sign })}`, {
    signal: AbortSignal.timeout(15_000),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json || String(json.code) !== '0') {
    throw new Error(`Lazada ${path} failed (code=${json?.code ?? res.status}: ${errText(json?.message)})`)
  }
  return json.data ?? {}
}
