export const PLATFORMS = ['shopee', 'lazada', 'tiktok', 'website']

export const PLATFORM_META = {
  shopee: { label: 'Shopee', className: 'bg-orange-100 text-orange-700' },
  lazada: { label: 'Lazada', className: 'bg-indigo-100 text-indigo-700' },
  tiktok: { label: 'TikTok', className: 'bg-neutral-900 text-white' },
  website: { label: 'Website', className: 'bg-emerald-100 text-emerald-700' },
}

export const shopKey = (platform, shopId) => `${platform}:${shopId}`
