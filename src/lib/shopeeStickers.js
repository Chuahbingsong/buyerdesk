// Shopee's own sticker packs for Malaysian shops, as Shopee's chat shows them.
// A sticker message is { sticker_package_id, sticker_id }; its picture lives on
// Shopee's sticker CDN. The pack list isn't in Shopee's public API, so it is kept here.
// Ids are in the order Shopee's picker shows them.

export const SHOPEE_STICKER_PACKS = [
  { id: 'orangutan_my_new', stickers: ['29', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '30', '22', '23', '24', '25', '26', '27', '28'] },
  { id: 'shrimp_my_new', stickers: ['0029', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0019', '0020', '0030', '0022', '0023', '0024', '0025', '0026', '0027', '0028'] },
  { id: 'xiaxiaobian_en', stickers: ['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0019', '0020', '0021', '0022', '0023', '0024', '0025', '0026', '0027', '0028', '0029', '0030', '0031', '0032', '0033', '0034', '0035', '0036'] },
  { id: 'sticker_en_choki', stickers: ['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0019', '0020', '0021', '0022', '0023', '0024', '0025', '0026', '0027', '0028', '0029', '0030', '0031', '0032', '0033', '0034', '0035', '0036', '0037', '0038', '0039', '0040', '0041', '0042', '0043', '0044', '0045', '0046', '0047', '0048', '0049', '0050', '0051', '0052', '0053', '0054', '0055', '0056', '0057', '0058', '0059', '0060', '0061'] },
  { id: 'tarsiers_my', stickers: ['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0020', '0022', '0023', '0024', '0025', '0026', '0027', '0028'] },
  { id: 'tarsiers2_my', stickers: ['0029', '0030', '0031', '0032', '0033', '0034', '0035', '0036', '0037', '0038', '0039', '0040'] },
]

const CDN = 'https://deo.shopeemobile.com/shopee/shopee-sticker-live-'
const safe = (v) => /^[A-Za-z0-9_-]{1,64}$/.test(String(v ?? ''))

/** Picture of one sticker, or the pack's icon when stickerId is 'icon'. */
export function shopeeStickerUrl(packageId, stickerId, region = 'MY') {
  if (!safe(packageId) || !safe(stickerId) || !safe(region)) return null
  const size = stickerId === 'icon' ? '@2x' : '@1x'
  return `${CDN}${String(region).toLowerCase()}/packs/${packageId}/${stickerId}${size}.png`
}
