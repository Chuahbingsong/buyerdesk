// Shared response helpers. Files under api/_lib are not deployed as functions
// (underscore prefix), so they don't count toward the Vercel Hobby 12-function cap.

export function json(res, status, body) {
  res.setHeader('Cache-Control', 'no-store')
  return res.status(status).json(body)
}

export function notImplemented(res, what, todo) {
  return json(res, 501, { error: 'Not implemented', action: what, todo })
}

export function readBody(req) {
  let body = req.body
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch {
      body = null
    }
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : {}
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
    // Message only: platform errors can carry tokens or response bodies.
    console.error(`[api] ${action} failed:`, String(err?.message ?? err).slice(0, 200))
    return json(res, 500, { error: 'Internal error' })
  }
}
