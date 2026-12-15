import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import FullScreenSpinner from '@/components/FullScreenSpinner'
import { findConversationForBuyer } from '@/lib/data'
import { chatApi } from '@/lib/api'

const PLATFORM_NAMES = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok Shop' }
// Only Shopee chat is wired up: the Lazada and TikTok apps lack chat API access.
const CHAT_PLATFORMS = new Set(['shopee'])

/**
 * /c?platform=&shop_id=&buyer_id=&buyer_name=
 * Opened from MyStore Hub's order page. Resolves to /chat/:id: the stored chat,
 * or (server side) one further back in Shopee's list, or a new empty chat for a
 * buyer who has never messaged, so the first reply can be sent from here.
 */
export default function DeepLinkPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  // finding | not_found | invalid | unsupported | unknown_shop | error
  const [status, setStatus] = useState('finding')

  const platform = params.get('platform')?.trim().toLowerCase() || null
  const shopId = params.get('shop_id')?.trim() || null
  const buyerId = params.get('buyer_id')?.trim() || null
  const buyerName = params.get('buyer_name')?.trim() || null

  useEffect(() => {
    if (!buyerId && !buyerName) {
      setStatus('invalid')
      return
    }
    if (platform && !CHAT_PLATFORMS.has(platform)) {
      setStatus('unsupported')
      return
    }
    let active = true
    setStatus('finding')
    ;(async () => {
      const local = await findConversationForBuyer({ platform, shopId, buyerId, buyerName })
      if (local) return local
      if (!buyerId || !shopId) return null
      const r = await chatApi.open({ platform: platform ?? 'shopee', shopId, buyerId, buyerName })
      return r?.conversation_uuid ?? null
    })()
      .then((id) => {
        if (!active) return
        if (id) navigate(`/chat/${id}`, { replace: true })
        else setStatus('not_found')
      })
      .catch((err) => {
        if (!active) return
        const code = err?.body?.code
        setStatus(code === 'unknown_shop' ? 'unknown_shop' : code === 'unsupported_platform' ? 'unsupported' : 'error')
      })
    return () => {
      active = false
    }
  }, [platform, shopId, buyerId, buyerName, navigate])

  if (status === 'finding') return <FullScreenSpinner label={t('deepLink.finding')} />

  const platformName = PLATFORM_NAMES[platform] ?? platform ?? ''
  const message = {
    invalid: t('deepLink.missingParams'),
    unsupported: t('deepLink.unsupported', { platform: platformName }),
    unknown_shop: t('deepLink.unknownShop'),
    error: t('common.loadFailed'),
    not_found: t('deepLink.notFound'),
  }[status]
  const hint =
    status === 'unsupported'
      ? t('deepLink.unsupportedHint', { platform: platformName })
      : status === 'not_found'
        ? t('deepLink.notFoundHint', { name: buyerName || buyerId })
        : null

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <UserX className="h-12 w-12 text-muted-foreground opacity-50" />
      <div className="space-y-1">
        <p className="font-semibold">{message}</p>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      <Button asChild variant="outline">
        <Link to="/" replace>
          {t('deepLink.toInbox')}
        </Link>
      </Button>
    </div>
  )
}
