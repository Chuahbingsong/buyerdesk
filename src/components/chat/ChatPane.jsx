import { Fragment, useLayoutEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Loader2, MessagesSquare, ReceiptText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMessages } from '@/hooks/useMessages'
import { formatDateSeparator, klDayKey } from '@/lib/time'
import BuyerAvatar from '@/components/inbox/BuyerAvatar'
import PlatformBadge from '@/components/inbox/PlatformBadge'
import MessageBubble from './MessageBubble'
import Composer from './Composer'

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

export default function ChatPane({ conversationId, conversation, shopName, onShowOrders }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { messages, loading, loadingOlder, olderCursor, loadOlder, error } = useMessages(conversationId)

  const scrollRef = useRef(null)
  const atBottomRef = useRef(true)
  const prependAnchorRef = useRef(null) // { height, top } captured before loading older
  const lastIdRef = useRef(null)

  const onScroll = (e) => {
    const el = e.currentTarget
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (el.scrollTop < 120 && olderCursor && !loadingOlder) {
      prependAnchorRef.current = { height: el.scrollHeight, top: el.scrollTop }
      loadOlder()
    }
  }

  // New chat: reset scroll bookkeeping.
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
              {loadingOlder ? t('chat.loadingOlder') : !olderCursor ? t('chat.beginning') : ' '}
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
                  <MessageBubble message={m} />
                </Fragment>
              )
            })}
          </>
        )}
      </div>

      <Composer key={conversationId} conversationId={conversationId} />
    </div>
  )
}
