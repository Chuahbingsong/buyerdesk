// Phone photos are often 3–8 MB (or HEIC on iPhone), over the 4 MB upload limit
// and not a type Shopee takes. Anything that isn't a small JPG/PNG/GIF is redrawn
// as a JPEG of at most MAX_SIDE px, which keeps it well under the limit.

export const SEND_TYPES = ['image/jpeg', 'image/png', 'image/gif']
const MAX_SIDE = 2048
const KEEP_BYTES = 1.5 * 1024 * 1024

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('decode_failed'))
    }
    img.src = url
  })
}

function toBlob(canvas, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
}

/** → a File ready to send, or throws Error('decode_failed') for a file the browser can't read. */
export async function prepareImage(file, maxBytes) {
  const okType = SEND_TYPES.includes(file.type)
  // GIFs keep their animation; only re-encode them if they're too big.
  if (okType && (file.size <= KEEP_BYTES || (file.type === 'image/gif' && file.size <= maxBytes))) return file

  const img = await loadImage(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff' // transparent PNG areas become white, not black
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

  for (const q of [0.85, 0.7, 0.55]) {
    const blob = await toBlob(canvas, q)
    if (blob && blob.size <= maxBytes) {
      const name = (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg'
      return new File([blob], name, { type: 'image/jpeg' })
    }
  }
  throw new Error('too_large')
}
