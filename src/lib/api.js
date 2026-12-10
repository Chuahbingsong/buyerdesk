import { supabase } from '@/lib/supabase'

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `Request failed (${status})`)
    this.status = status
    this.body = body
  }
}

/**
 * Calls a Vercel function in /api with the user's Supabase JWT.
 * e.g. callApi('chat', 'send', { conversation_uuid, text })
 */
export async function callApi(fn, action, body = {}) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const res = await fetch(`/api/${fn}?action=${encodeURIComponent(action)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON (e.g. `vite` dev server has no /api) */
  }
  if (!res.ok) throw new ApiError(res.status, json)
  return json
}

export const chatApi = {
  send: (conversationUuid, text) => callApi('chat', 'send', { conversation_uuid: conversationUuid, text }),
  markRead: (conversationUuid) => callApi('chat', 'read', { conversation_uuid: conversationUuid }),
  // TODO: upload will need multipart or a signed URL flow; JSON placeholder for now.
  upload: (conversationUuid, fileName) => callApi('chat', 'upload', { conversation_uuid: conversationUuid, file_name: fileName }),
}
