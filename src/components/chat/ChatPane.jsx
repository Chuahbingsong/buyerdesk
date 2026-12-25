import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Loader2, MessagesSquare, ReceiptText } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useMessages } from '@/hooks/useMessages'
import { cardsApi, chatApi } from '@/lib/api'
import { formatDateSeparator, klDayKey } from '@/lib/time'
import BuyerAvatar from '@/components/inbox/BuyerAvatar'
import PlatformBadge from '@/components/inbox/PlatformBadge'
import MessageBubble from './MessageBubble'
import Composer from './Composer'

const STALE_BUYER_MS = 7 * 24 * 60 * 60 * 1000
const SELLER_STREAK = 5

export function ChatEmptyState() {
  const { t } = useTranslation()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-muted-foreground">
      <MessagesSquare className="h-12 w-12 opacity-40" />
      <div>
        <p className="font-medium text-foreground">{t('chat.emptyTitle')}</p>
        <p className="text-sm">{t('chat.emptyBody')}</p>
      </div>
    </div>
  )
}

function sendErrorText(err, t) {
  if ([404, 405, 501].includes(err?.status)) return t('chat.notImplemented')
  if (err?.body?.code === 'too_long') return t('chat.tooLong')
  return err?.message ?? String(err)
}

/** Shopee-policy warnings shown above the composer (non-blocking). */
function useSendWarnings(messages, conversation) {
  return useMemo(() => {
    const out = []
    const real = messages.filter((m) => m.from_role !== 'system' && m.status !== 'failed')
    const lastBuyer = [...real].reverse().find((m) => m.from_role === 'buyer')
    const lastBuyerAt =
      lastBuyer?.created_at ?? (conversation?.last_message_from === 'buyer' ? conversation.last_message_at : null)
    if (lastBuyerAt && Date.now() - Date.parse(lastBuyerAt) > STALE_BUYER_MS) out.push('buyer_inactive_7d')
    let streak = 0
    for (let i = real.length - 1; i >= 0 && real[i].from_role === 'seller'; i--) streak++
    if (streak >= SELLER_STREAK) out.push('seller_streak_5')
    return out
  }, [messages, conversation])
}

export default function ChatPane({ conversationId, conversation, shopName, onShowOrders, onRead, onSendCardReady }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { messages, loading, loadingOlder, hasOlder, loadOlder, error, upsertLocal, removeLocal } =
    useMessages(conversationId)
  const warnings = useSendWarnings(messages, conversation)

  // ---------- sending (optimistic) ----------

  const applyResult = useCallback(
    (clientId, result) => {
      if (result?.replaced_id) removeLocal(result.replaced_id)
      if (result?.message) upsertLocal(result.message)
    },
    [removeLocal, upsertLocal],
  )

  const markFailed = useCallback(
    (clientId, err) => {
      // Server-side failures return the stored row (status 'failed' + send_error).
      const row = err?.body?.row
      upsertLocal(row ? row : { id: clientId, status: 'failed' })
      toast.error(sendErrorText(err, t))
    },
    [upsertLocal, t],
  )

  const sendText = useCallback(
    async (text, clientId = crypto.randomUUID()) => {
      upsertLocal({
        id: clientId,
        conversation_uuid: conversationId,
        platform: conversation?.platform,
        message_id: `local:${clientId}`,
        from_role: 'seller',
        message_type: 'text',
        text,
        content: { text },
        status: 'sending',
        created_at: new Date().toISOString(),
        _retry: { kind: 'text', text },
      })
      try {
        applyResult(clientId, await chatApi.send(conversationId, text, clientId))
      } catch (err) {
        markFailed(clientId, err)
      }
    },
    [conversationId, conversation?.platform, upsertLocal, applyResult, markFailed],
  )

  const sendImage = useCallback(
    async (file, clientId = crypto.randomUUID()) => {
      const preview = URL.createObjectURL(file)
      upsertLocal({
        id: clientId,
        conversation_uuid: conversationId,
        platform: conversation?.platform,
        message_id: `local:${clientId}`,
        from_role: 'seller',
        message_type: 'image',
        text: null,
        content: { url: preview, thumb_url: preview },
        status: 'sending',
        created_at: new Date().toISOString(),
        _retry: { kind: 'image', file },
      })
      try {
        applyResult(clientId, await chatApi.upload(conversationId, file, clientId))
      } catch (err) {
        markFailed(clientId, err)
      }
    },
    [conversationId, conversation?.platform, upsertLocal, applyResult, markFailed],
  )

  // card: { kind: 'order'|'item'|'voucher', order_sn?, item_id?, voucher_id?, voucher_code?, display }
  const sendCard = useCallback(
    async (card, clientId = crypto.randomUUID()) => {
      const { kind, display, ...ids } = card
      upsertLocal({
        id: clientId,
        conversation_uuid: conversationId,
        platform: conversation?.platform,
        message_id: `local:${clientId}`,
        from_role: 'seller',
        message_type: kind,
        text: null,
        content: { ...display, ...ids },
        status: 'sending',
        created_at: new Date().toISOString(),
        _retry: { kind: 'card', card },
      })
      try {
        applyResult(clientId, await cardsApi.send(conversationId, card, clientId))
      } catch (err) {
        markFailed(clientId, err)
        // Shopee may not take voucher cards from the API: offer the code as a text message instead.
        if (kind === 'voucher' && ids.voucher_code) {
          const lines = [display?.name, `Voucher code: ${ids.voucher_code}`, display?.detail].filter(Boolean)
          toast(t('attach.voucherCardFailed'), {
            duration: 15000,
            action: { label: t('attach.sendCodeAsText'), onClick: () => sendText(lines.join('\n')) },
          })
        }
      }
    },
    [conversationId, conversation?.platform, upsertLocal, applyResult, markFailed, sendText, t],
  )

  // Lets the order panel beside the chat send an order card through the same path.
  useEffect(() => {
    onSendCardReady?.(sendCard)
    return () => onSendCardReady?.(null)
  }, [sendCard, onSendCardReady])

  const retry = useCallback(
    (m) => {
      if (m._retry?.kind === 'image') return sendImage(m._retry.file, m.id)
      if (m._retry?.kind === 'card') return sendCard(m._retry.card, m.id)
      const text = m._retry?.text ?? m.text ?? m.content?.text
      if (text) return sendText(text, m.id)
      toast.error(t('chat.cannotRetry'))
    },
    [sendImage, sendText, sendCard, t],
  )

  // ---------- mark read (after messages are loaded; again when new buyer messages arrive) ----------

  const readKeyRef = useRef(null)
  const lastMessageId = messages[messages.length - 1]?.id
  useEffect(() => {
    if (loading || !conversation || conversation.id !== conversationId || !(conversation.unread_count > 0)) return
    const key = `${conversationId}:${lastMessageId ?? ''}:${conversation.unread_count}`
    if (readKeyRef.current === key) return
    readKeyRef.current = key
    onRead?.(conversationId)
    chatApi.markRead(conversationId).catch((err) => console.warn('[read] failed:', err.status ?? err.message))
  }, [loading, conversation, conversationId, lastMessageId, onRead])

  // ---------- scrolling ----------

  const scrollRef = useRef(null)
  const atBottomRef = useRef(true)
  const prependAnchorRef = useRef(null) // { height, top } captured before loading older
  const lastIdRef = useRef(null)

  const requestOlder = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    prependAnchorRef.current = { height: el.scrollHeight, top: el.scrollTop }
    loadOlder()
  }, [loadOlder])

  const onScroll = (e) => {
    const el = e.currentTarget
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (el.scrollTop < 120 && hasOlder && !loadingOlder) requestOlder()
  }

  useLayoutEffect(() => {
    atBottomRef.current = true
    lastIdRef.current = null
    prependAnchorRef.current = null
  }, [conversationId])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || loading) return
    const lastId = messages[messages.length - 1]?.id ?? null
    const anchor = prependAnchorRef.current
    if (anchor && lastId === lastIdRef.current) {
      // Older page was prepended: keep the same message under the viewport.
      if (!loadingOlder) {
        el.scrollTop = el.scrollHeight - anchor.height + anchor.top
        prependAnchorRef.current = null
      }
    } else if (lastId !== lastIdRef.current) {
      const isFirstPaint = lastIdRef.current === null
      const mine = messages[messages.length - 1]?.from_role === 'seller'
      if (isFirstPaint || atBottomRef.current || mine) el.scrollTop = el.scrollHeight
    }
    lastIdRef.current = lastId
  }, [messages, loading, loadingOlder])

  // Short history that doesn't fill the pane can't be scrolled: fetch older automatically.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || loading || loadingOlder || !hasOlder) return
    if (el.scrollHeight <= el.clientHeight + 8) requestOlder()
  }, [loading, loadingOlder, hasOlder, messages.length, requestOlder])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="pt-safe flex-none border-b bg-card">
        <div className="flex h-14 items-center gap-2 px-2 lg:px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => navigate('/')} aria-label={t('common.back')}>
            <ArrowLeft />
          </Button>
          <BuyerAvatar name={conversation?.buyer_name} src={conversation?.buyer_avatar} className="h-9 w-9" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{conversation?.buyer_name || t('inbox.unknownBuyer')}</p>
            {conversation && <PlatformBadge platform={conversation.platform} shopName={shopName} />}
          </div>
          <Button variant="outline" size="sm" className="lg:hidden" onClick={onShowOrders}>
            <ReceiptText />
            {t('chat.orders')}
          </Button>
        </div>
      </header>

      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto bg-muted/40 px-3 py-2">
        {loading ? (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : error && messages.length === 0 ? (
          <p className="p-6 text-center text-sm text-destructive">{t('common.loadFailed')}</p>
        ) : messages.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">{t('chat.noMessages')}</p>
        ) : (
          <>
            <p className="py-2 text-center text-xs text-muted-foreground">
              {loadingOlder ? t('chat.loadingOlder') : !hasOlder ? t('chat.beginning') : ' '}
            </p>
            {messages.map((m, i) => {
              const day = klDayKey(m.created_at)
              const newDay = i === 0 || klDayKey(messages[i - 1].created_at) !== day
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="my-3 flex items-center gap-3 text-[11px] text-muted-foreground">
                      <div className="h-px flex-1 bg-border" />
                      {formatDateSeparator(m.created_at, t, i18n.language)}
                      <div className="h-px flex-1 bg-border" />
                    </div>
                  )}
                  <MessageBubble message={m} platform={conversation?.platform} onRetry={retry} />
                </Fragment>
              )
            })}
          </>
        )}
      </div>

      {String(conversation?.conversation_id ?? '').startsWith('pending:') && (
        <p className="border-t bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{t('chat.newChatHint')}</p>
      )}
      <Composer
        key={conversationId}
        conversation={conversation}
        shopName={shopName}
        warnings={warnings}
        onSendText={sendText}
        onSendImage={sendImage}
        onSendCard={sendCard}
      />
    </div>
  )
}
