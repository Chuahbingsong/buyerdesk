// Request body helpers for plain Vercel Node functions (not Next.js).
// Vercel parses req.body lazily, only when it's accessed. Paths that need the
// exact bytes (webhook signature, multipart upload) call readRawBody BEFORE
// anything reads req.body, and must never access req.body themselves.

const MAX_BODY = 5 * 1024 * 1024 // Vercel caps request bodies at 4.5 MB anyway

/** Returns the raw request body as a Buffer (cached on req). */
export async function readRawBody(req) {
  if (req._rawBody) return req._rawBody
  let buf = Buffer.alloc(0)

  if (req.readable && !req.readableEnded) {
    buf = await new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      const timer = setTimeout(() => reject(new Error('body read timeout')), 8000)
      req.on('data', (c) => {
        size += c.length
        if (size > MAX_BODY) {
          clearTimeout(timer)
          reject(Object.assign(new Error('Body too large'), { status: 413 }))
          req.destroy()
          return
        }
        chunks.push(c)
      })
      req.on('end', () => {
        clearTimeout(timer)
        resolve(Buffer.concat(chunks))
      })
      req.on('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
    })
  }

  // Stream already consumed by a body parser: fall back to what it left us.
  if (buf.length === 0 && req.body != null) {
    if (Buffer.isBuffer(req.body)) buf = req.body
    else if (typeof req.body === 'string') buf = Buffer.from(req.body)
    else {
      req._rawBodyInexact = true // re-serialized: NOT byte-exact
      buf = Buffer.from(JSON.stringify(req.body))
    }
  }

  req._rawBody = buf
  return buf
}

/** Parsed JSON object body ({} when absent or invalid). */
export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Array.isArray(req.body) ? {} : req.body
  }
  let text
  if (typeof req.body === 'string') text = req.body
  else text = (await readRawBody(req)).toString('utf8')
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Minimal multipart/form-data parser (single request, small files).
 * Returns { fields: {name: string}, files: [{ field, filename, contentType, data }] }.
 */
export function parseMultipart(buffer, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '')
  if (!m) throw Object.assign(new Error('multipart boundary missing'), { status: 400 })
  const boundary = Buffer.from(`--${(m[1] || m[2]).trim()}`)
  const fields = {}
  const files = []

  let pos = buffer.indexOf(boundary)
  while (pos !== -1) {
    const start = pos + boundary.length
    // "--" right after the boundary marks the end.
    if (buffer[start] === 0x2d && buffer[start + 1] === 0x2d) break
    const next = buffer.indexOf(boundary, start)
    if (next === -1) break
    // Part = CRLF headers CRLF CRLF body CRLF
    const part = buffer.subarray(start + 2, next - 2)
    const sep = part.indexOf('\r\n\r\n')
    if (sep !== -1) {
      const headers = part.subarray(0, sep).toString('utf8')
      const data = part.subarray(sep + 4)
      const disp = /content-disposition:[^\r\n]*/i.exec(headers)?.[0] ?? ''
      const name = /\bname="([^"]*)"/i.exec(disp)?.[1]
      const filename = /\bfilename="([^"]*)"/i.exec(disp)?.[1]
      const type = /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim()
      if (name != null) {
        if (filename != null) files.push({ field: name, filename, contentType: type || 'application/octet-stream', data })
        else fields[name] = data.toString('utf8')
      }
    }
    pos = next
  }
  return { fields, files }
}
