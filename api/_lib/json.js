// Shopee IDs and nanosecond timestamps are int64 and can exceed
// Number.MAX_SAFE_INTEGER, which JSON.parse silently rounds. parseJsonSafe
// quotes any bare integer of 16+ digits before parsing so it survives as a
// string. If that rewrite ever lands inside a string literal it produces
// invalid JSON, and we fall back to a plain parse.
const BIG_INT = /([:[,]\s*)(-?\d{16,})(?=\s*[,\]}])/g

export function parseJsonSafe(text) {
  try {
    return JSON.parse(text.replace(BIG_INT, '$1"$2"'))
  } catch {
    return JSON.parse(text)
  }
}

/** JSON.stringify that writes BigInt values as bare integers (for int64 request fields). */
export function stringifyInt64(value) {
  return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? `__INT64__${v}` : v)).replace(
    /"__INT64__(-?\d+)"/g,
    '$1',
  )
}

/** int64 field value: Number when safe, BigInt otherwise (use with stringifyInt64). */
export function int64(v) {
  const s = String(v).trim()
  if (!/^-?\d+$/.test(s)) throw new Error('not an integer id')
  const n = Number(s)
  return Number.isSafeInteger(n) ? n : BigInt(s)
}
