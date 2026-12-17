import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Loader2, SendHorizontal, UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import FullScreenSpinner from '@/components/FullScreenSpinner'
import { findConversationForBuyer } from '@/lib/data'
import { chatApi } from '@/lib/api'

const MAX_TEXT = 600 // Shopee per-message limit, also enforced server-side

/**
 * /c?platform=&shop_id=&buyer_id=&buyer_name=&order_sn=
 * Opened from MyStore Hub's order page. Resolves to /chat/:id. For Shopee,
 * when Buyerdesk has no stored chat, it looks the chat up on Shopee (sync
 * only keeps the newest chats), and when there is none at all it lets the
 * seller send the first message, which makes Shopee create the chat.
 */
export default function DeepLinkPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  // finding | searching | start | not_found | invalid | unknown_shop | error
  const [status, setStatus] = useState('finding')
  const [buyer, setBuyer] = useState({ id: null, name: null })
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState(null)
  const [sentPending, setSentPending] = useState(false)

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

      setStatus('searching')
      const r = await chatApi.openBuyer({ shopId, buyerId, buyerName, orderSn })
      if (!active) return
      if (r?.conversation_uuid) return navigate(`/chat/${r.conversation_uuid}`, { replace: true })
      setBuyer({ id: r?.buyer_id ?? buyerId, name: r?.buyer_name ?? buyerName })
      setStatus(r?.can_start ? 'start' : 'not_found')
    })().catch((err) => {
      if (!active) return
      setStatus(err?.body?.code === 'unknown_shop' ? 'unknown_shop' : 'error')
    })
    return () => {
      active = false
    }
  }, [platform, shopId, buyerId, buyerName, orderSn, isShopee, navigate])

  const body = text.trim()
  const tooLong = [...body].length > MAX_TEXT

  const send = async () => {
    if (!body || tooLong || sending) return
    setSending(true)
    setSendError(null)
    try {
      const r = await chatApi.start({ shopId, buyerId: buyer.id, buyerName: buyer.name, text: body })
      if (r?.conversation_uuid) return navigate(`/chat/${r.conversation_uuid}`, { replace: true })
      setSentPending(true)
      setText('')
    } catch (err) {
      const detail = err?.body?.detail || err?.body?.code || err?.message || ''
      setSendError(t('deepLink.sendFailed', { detail }))
    } finally {
      setSending(false)
    }
  }

  if (status === 'finding') return <FullScreenSpinner label={t('deepLink.finding')} />
  if (status === 'searching') return <FullScreenSpinner label={t('deepLink.searchingShopee')} />

  const toInbox = (
    <Button asChild variant="outline">
      <Link to="/" replace>
        {t('deepLink.toInbox')}
      </Link>
    </Button>
  )

  if (status === 'start') {
    const name = buyer.name || buyer.id
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 p-6">
        <div className="space-y-1 text-center">
          <p className="font-semibold">{t('deepLink.startTitle', { name })}</p>
          <p className="text-sm text-muted-foreground">{t('deepLink.startHint')}</p>
        </div>
        {sentPending ? (
          <p className="text-center text-sm">{t('deepLink.sentPending')}</p>
        ) : (
          <>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('deepLink.startPlaceholder')}
              rows={4}
              autoFocus
              disabled={sending}
            />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className={tooLong ? 'text-destructive' : undefined}>
                {[...body].length}/{MAX_TEXT}
              </span>
              <Button onClick={send} disabled={!body || tooLong || sending} className="gap-1.5">
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <SendHorizontal className="h-4 w-4" />}
                {sending ? t('deepLink.sending') : t('deepLink.send')}
              </Button>
            </div>
            {sendError && <p className="text-sm text-destructive">{sendError}</p>}
          </>
        )}
        <div className="flex justify-center">{toInbox}</div>
      </div>
    )
  }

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
      {toInbox}
    </div>
  )
}
