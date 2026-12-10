import { useEffect, useMemo, useState } from 'react'
import { useMatch } from 'react-router-dom'
import ConversationList from '@/components/inbox/ConversationList'
import ChatPane, { ChatEmptyState } from '@/components/chat/ChatPane'
import OrderPanel from '@/components/orders/OrderPanel'
import { useConversations } from '@/hooks/useConversations'
import { useShops } from '@/hooks/useShops'
import { chatApi } from '@/lib/api'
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
  const [tab, setTab] = useState('all')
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

  // Mark read when a chat is opened: clear the badge locally and tell the API.
  const { patchLocal } = list
  useEffect(() => {
    if (!activeId) return
    patchLocal(activeId, { unread_count: 0 })
    chatApi.markRead(activeId).catch(() => {}) // TODO: 501 until /api/chat?action=read is implemented
  }, [activeId, patchLocal])

  const [showOrders, setShowOrders] = useState(false)
  useEffect(() => setShowOrders(false), [activeId])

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
        />
      </aside>

      <main className={cn('min-w-0 flex-1 flex-col lg:flex', activeId && !showOrders ? 'flex' : 'hidden')}>
        {activeId ? (
          <ChatPane
            conversationId={activeId}
            conversation={conversation}
            shopName={shopName}
            onShowOrders={() => setShowOrders(true)}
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
        <OrderPanel conversation={conversation} shopName={shopName} onBack={() => setShowOrders(false)} />
      </aside>
    </div>
  )
}
