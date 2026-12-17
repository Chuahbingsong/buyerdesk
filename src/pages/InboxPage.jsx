import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMatch } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import ConversationList from '@/components/inbox/ConversationList'
import ChatPane, { ChatEmptyState } from '@/components/chat/ChatPane'
import OrderPanel from '@/components/orders/OrderPanel'
import { useConversations } from '@/hooks/useConversations'
import { useShops } from '@/hooks/useShops'
import { runSync } from '@/lib/sync'
import { fetchConversation } from '@/lib/data'
import { shopKey } from '@/lib/platforms'
import { cn } from '@/lib/utils'

function useDebounced(value, ms) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}

/**
 * Desktop (lg+): list | chat | orders side by side.
 * Mobile: one column at a time — list → chat → orders, each with a back button.
 */
export default function InboxPage() {
  const match = useMatch('/chat/:conversationId')
  const activeId = match?.params.conversationId ?? null

  const [scope, setScope] = useState({})
  // A push for several waiting chats opens /?tab=unreplied.
  const [tab, setTab] = useState(() =>
    new URLSearchParams(window.location.search).get('tab') === 'unreplied' ? 'unreplied' : 'all',
  )
  const [searchInput, setSearchInput] = useState('')
  const search = useDebounced(searchInput, 300)
  const filter = useMemo(() => ({ ...scope, tab, search }), [scope, tab, search])

  // Open conversation when it is not in the loaded page (deep link, filtered out, page 2+).
  const [fetched, setFetched] = useState(null)
  const list = useConversations(filter, {
    onRealtimeRow: (row) => setFetched((cur) => (cur && cur.id === row.id ? { ...cur, ...row } : cur)),
  })
  const { shops, byKey } = useShops()

  const inList = list.rows.find((r) => r.id === activeId)
  const conversation = inList ?? (fetched?.id === activeId ? fetched : null)
  const shopName = conversation ? byKey[shopKey(conversation.platform, conversation.shop_id)]?.shop_name : null

  useEffect(() => {
    if (!activeId || inList || fetched?.id === activeId) return
    let active = true
    fetchConversation(activeId)
      .then((row) => active && row && setFetched(row))
      .catch(() => {})
    return () => {
      active = false
    }
  }, [activeId, inList, fetched?.id])

  // ChatPane calls /api/chat?action=read; this clears the badge locally right away.
  const { patchLocal } = list
  const onRead = useCallback(
    (id) => {
      patchLocal(id, { unread_count: 0 })
      setFetched((cur) => (cur?.id === id ? { ...cur, unread_count: 0 } : cur))
    },
    [patchLocal],
  )

  // Sync conversations from the platforms on app open and when it comes back into view (throttled to 60 s
  // in lib/sync.js) and from the Refresh button. Results arrive via realtime.
  const { t } = useTranslation()
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => {
      runSync().catch((err) => console.warn('[sync] on open failed:', err.status ?? err.message))
    }, 800)
    // Also when the user comes back to the app (e.g. after replying in Shopee).
    // Still throttled to 60 s by runSync; no interval.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      runSync().catch((err) => console.warn('[sync] on focus failed:', err.status ?? err.message))
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const r = await runSync({ force: true })
      if (r?.failed?.length) toast.warning(t('inbox.syncPartial', { count: r.failed.length }))
      else if (r) toast.success(t('inbox.synced', { count: r.upserted }))
    } catch (err) {
      toast.error(t('inbox.syncFailed', { message: err.message }))
    } finally {
      setRefreshing(false)
    }
  }, [t])

  const [showOrders, setShowOrders] = useState(false)
  useEffect(() => setShowOrders(false), [activeId])

  // The order panel sends an order card through the open chat (same bubble, retry and errors).
  const sendCardRef = useRef(null)
  const onSendCardReady = useCallback((fn) => {
    sendCardRef.current = fn
  }, [])
  const onSendOrder = useCallback((card) => {
    if (!sendCardRef.current) return false
    sendCardRef.current(card)
    setShowOrders(false) // on mobile, go back to the chat to see it sending
    return true
  }, [])

  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className={cn('w-full min-w-0 flex-col lg:flex lg:w-[340px] lg:flex-none lg:border-r', activeId ? 'hidden' : 'flex')}>
        <ConversationList
          list={list}
          shops={shops}
          shopsByKey={byKey}
          scope={scope}
          onScopeChange={setScope}
          tab={tab}
          onTabChange={setTab}
          searchInput={searchInput}
          onSearchChange={setSearchInput}
          activeId={activeId}
          onRefresh={onRefresh}
          refreshing={refreshing}
        />
      </aside>

      <main className={cn('min-w-0 flex-1 flex-col lg:flex', activeId && !showOrders ? 'flex' : 'hidden')}>
        {activeId ? (
          <ChatPane
            conversationId={activeId}
            conversation={conversation}
            shopName={shopName}
            onShowOrders={() => setShowOrders(true)}
            onRead={onRead}
            onSendCardReady={onSendCardReady}
          />
        ) : (
          <ChatEmptyState />
        )}
      </main>

      <aside
        className={cn(
          'w-full min-w-0 flex-col lg:flex lg:w-[300px] lg:flex-none lg:border-l xl:w-[340px]',
          activeId && showOrders ? 'flex' : 'hidden',
        )}
      >
        <OrderPanel conversation={conversation} shopName={shopName} onBack={() => setShowOrders(false)} onSendOrder={onSendOrder} />
      </aside>
    </div>
  )
}
