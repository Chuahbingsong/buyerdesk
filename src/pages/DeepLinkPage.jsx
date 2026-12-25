import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import FullScreenSpinner from '@/components/FullScreenSpinner'
import { findConversationForBuyer } from '@/lib/data'
import { chatApi } from '@/lib/api'

/**
 * /c?platform=&shop_id=&buyer_id=&buyer_name=&order_sn=
 * Opened from MyStore Hub's order page. Always lands in /chat/:id. For Shopee,
 * when Buyerdesk has no stored chat, the server looks it up on Shopee (sync
 * only keeps the newest chats), and when the buyer has never chatted it opens
 * an empty chat whose first send starts the conversation on Shopee.
 */
export default function DeepLinkPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  // finding | searching | not_found | invalid | unknown_shop | error
  const [status, setStatus] = useState('finding')
  const [buyer, setBuyer] = useState({ id: null, name: null })

  const platform = params.get('platform')?.trim() || null
  const shopId = params.get('shop_id')?.trim() || null
  const buyerId = params.get('buyer_id')?.trim() || null
  const buyerName = params.get('buyer_name')?.trim() || null
  const orderSn = params.get('order_sn')?.trim() || null
  const isShopee = !platform || platform === 'shopee'

  useEffect(() => {
    if (!buyerId && !buyerName && !orderSn) {
      setStatus('invalid')
      return
    }
    let active = true
    setStatus('finding')
    setBuyer({ id: buyerId, name: buyerName })
    ;(async () => {
      const id =
        buyerId || buyerName ? await findConversationForBuyer({ platform, shopId, buyerId, buyerName }) : null
      if (!active) return
      if (id) return navigate(`/chat/${id}`, { replace: true })
      if (!isShopee || !shopId) return setStatus('not_found')

      // Finds the chat on Shopee, or opens a new one that the first send starts.
      setStatus('searching')
      const r = await chatApi.openBuyer({ shopId, buyerId, buyerName, orderSn })
      if (!active) return
      if (r?.conversation_uuid) return navigate(`/chat/${r.conversation_uuid}`, { replace: true })
      setBuyer({ id: r?.buyer_id ?? buyerId, name: r?.buyer_name ?? buyerName })
      setStatus('not_found')
    })().catch((err) => {
      if (!active) return
      setStatus(err?.body?.code === 'unknown_shop' ? 'unknown_shop' : 'error')
    })
    return () => {
      active = false
    }
  }, [platform, shopId, buyerId, buyerName, orderSn, isShopee, navigate])

  if (status === 'finding') return <FullScreenSpinner label={t('deepLink.finding')} />
  if (status === 'searching') return <FullScreenSpinner label={t('deepLink.searchingShopee')} />

  const message =
    status === 'invalid'
      ? t('deepLink.missingParams')
      : status === 'unknown_shop'
        ? t('deepLink.unknownShop')
        : status === 'error'
          ? t('common.loadFailed')
          : t('deepLink.notFound')

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <UserX className="h-12 w-12 text-muted-foreground opacity-50" />
      <div className="space-y-1">
        <p className="font-semibold">{message}</p>
        {status === 'not_found' && (
          <p className="text-sm text-muted-foreground">
            {isShopee && shopId && !buyer.id
              ? t('deepLink.noBuyerId')
              : t('deepLink.notFoundHint', { name: buyer.name || buyer.id })}
          </p>
        )}
      </div>
      <Button asChild variant="outline">
        <Link to="/" replace>
          {t('deepLink.toInbox')}
        </Link>
      </Button>
    </div>
  )
}
