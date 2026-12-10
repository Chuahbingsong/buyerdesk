import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import FullScreenSpinner from '@/components/FullScreenSpinner'
import { findConversationForBuyer } from '@/lib/data'

/**
 * /c?platform=&shop_id=&buyer_id=&buyer_name=
 * Opened from MyStore Hub's order page. Resolves to /chat/:id, or explains
 * that this buyer has never chatted.
 */
export default function DeepLinkPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [status, setStatus] = useState('finding') // finding | not_found | invalid | error

  const platform = params.get('platform')?.trim() || null
  const shopId = params.get('shop_id')?.trim() || null
  const buyerId = params.get('buyer_id')?.trim() || null
  const buyerName = params.get('buyer_name')?.trim() || null

  useEffect(() => {
    if (!buyerId && !buyerName) {
      setStatus('invalid')
      return
    }
    let active = true
    setStatus('finding')
    findConversationForBuyer({ platform, shopId, buyerId, buyerName })
      .then((id) => {
        if (!active) return
        if (id) navigate(`/chat/${id}`, { replace: true })
        else setStatus('not_found')
      })
      .catch(() => active && setStatus('error'))
    return () => {
      active = false
    }
  }, [platform, shopId, buyerId, buyerName, navigate])

  if (status === 'finding') return <FullScreenSpinner label={t('deepLink.finding')} />

  const message =
    status === 'invalid' ? t('deepLink.missingParams') : status === 'error' ? t('common.loadFailed') : t('deepLink.notFound')

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <UserX className="h-12 w-12 text-muted-foreground opacity-50" />
      <div className="space-y-1">
        <p className="font-semibold">{message}</p>
        {status === 'not_found' && (
          <p className="text-sm text-muted-foreground">
            {t('deepLink.notFoundHint', { name: buyerName || buyerId })}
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
