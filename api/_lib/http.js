// Shared response helpers. Files under api/_lib are not deployed as functions
// (underscore prefix), so they don't count toward the Vercel Hobby 12-function cap.

export function json(res, status, body) {
  res.setHeader('Cache-Control', 'no-store')
  return res.status(status).json(body)
}

export function notImplemented(res, what, todo) {
  return json(res, 501, { error: 'Not implemented', action: what, todo })
}

/** Throw from a handler to send `status` with `body` (merged with { error }). */
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

/**
 * Routes ?action=… to a handler. routes: { [action]: { methods: ['POST'], handler(req, res, ctx) } }
 */
export async function dispatch(req, res, routes, ctx = {}) {
  const action = String(req.query?.action ?? '')
  const route = routes[action]
  if (!route) {
    return json(res, 400, { error: 'Unknown or missing ?action=', allowed: Object.keys(routes) })
  }
  if (route.methods && !route.methods.includes(req.method)) {
    res.setHeader('Allow', route.methods.join(', '))
    return json(res, 405, { error: 'Method not allowed' })
  }
  try {
    return await route.handler(req, res, ctx)
  } catch (err) {
    if (err instanceof HttpError) return json(res, err.status, { error: err.message, ...err.extra })
    if (err?.name === 'ShopeeError') {
      // Only the Shopee error code + request id: never tokens or full bodies.
      console.error(`[api] ${action} shopee error:`, err.code, err.requestId ?? '')
      return json(res, 502, { error: 'Shopee API error', code: err.code, detail: err.publicMessage })
    }
    if (err?.name === 'MyStoreHubError') {
      console.error(`[api] ${action} mystorehub error:`, err.status)
      return json(res, 502, { error: 'MyStore Hub error', status: err.status })
    }
    if (err?.status === 413) return json(res, 413, { error: 'Body too large' })
    console.error(`[api] ${action} failed:`, String(err?.message ?? err).slice(0, 200))
    return json(res, 500, { error: 'Internal error' })
  }
}
