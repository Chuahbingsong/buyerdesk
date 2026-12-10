import { useEffect, useState } from 'react'
import { fetchShops } from '@/lib/data'
import { shopKey } from '@/lib/platforms'

// Shops change rarely: one fetch per page load, shared by every caller.
let cache = null

export function useShops() {
  const [shops, setShops] = useState(cache ?? [])
  const [error, setError] = useState(null)

  useEffect(() => {
    if (cache) return
    let active = true
    fetchShops()
      .then((rows) => {
        cache = rows
        if (active) setShops(rows)
      })
      .catch((err) => active && setError(err))
    return () => {
      active = false
    }
  }, [])

  const byKey = Object.fromEntries(shops.map((s) => [shopKey(s.platform, s.shop_id), s]))
  return { shops, byKey, error }
}
