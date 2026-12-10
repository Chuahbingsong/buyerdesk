import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Loader2, RefreshCw, Search, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PLATFORM_META, PLATFORMS, shopKey } from '@/lib/platforms'
import { cn } from '@/lib/utils'
import ConversationRow from './ConversationRow'

function Chip({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
        active ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-accent',
      )}
    >
      {children}
    </button>
  )
}

/**
 * Left column. Filter state is owned by InboxPage so it survives switching chats.
 * scope: { platform?, shopId? }   tab: 'all'|'unread'|'unreplied'
 */
export default function ConversationList({
  list,
  shops,
  shopsByKey,
  scope,
  onScopeChange,
  tab,
  onTabChange,
  searchInput,
  onSearchChange,
  activeId,
  onRefresh,
  refreshing,
}) {
  const { t } = useTranslation()
  const platforms = PLATFORMS.filter((p) => shops.some((s) => s.platform === p))

  const onScroll = (e) => {
    const el = e.currentTarget
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) list.loadMore()
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <header className="pt-safe border-b">
        <div className="flex h-14 items-center justify-between px-4">
          <h1 className="text-lg font-semibold">{t('inbox.title')}</h1>
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label={t('inbox.refresh')}
              title={t('inbox.refresh')}
            >
              <RefreshCw className={refreshing ? 'animate-spin' : ''} />
            </Button>
            <Button variant="ghost" size="icon" asChild aria-label={t('inbox.settings')}>
              <Link to="/settings">
                <Settings />
              </Link>
            </Button>
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto px-3 pb-2 [scrollbar-width:none]">
          <Chip active={!scope.platform} onClick={() => onScopeChange({})}>
            {t('inbox.all')}
          </Chip>
          {platforms.length > 1 &&
            platforms.map((p) => (
              <Chip key={p} active={scope.platform === p && !scope.shopId} onClick={() => onScopeChange({ platform: p })}>
                {PLATFORM_META[p]?.label ?? p}
              </Chip>
            ))}
          {shops.map((s) => (
            <Chip
              key={s.id}
              active={scope.platform === s.platform && scope.shopId === s.shop_id}
              onClick={() => onScopeChange({ platform: s.platform, shopId: s.shop_id })}
            >
              {s.shop_name}
            </Chip>
          ))}
        </div>

        <div className="space-y-2 px-3 pb-3">
          <Tabs value={tab} onValueChange={onTabChange}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="all">{t('inbox.all')}</TabsTrigger>
              <TabsTrigger value="unread">{t('inbox.unread')}</TabsTrigger>
              <TabsTrigger value="unreplied">{t('inbox.unreplied')}</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchInput}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t('inbox.search')}
              className="pl-8"
            />
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto" onScroll={onScroll}>
        {list.loading ? (
          <div className="flex justify-center p-6 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : list.error && list.rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-destructive">{t('common.loadFailed')}</p>
        ) : list.rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">{t('inbox.empty')}</p>
        ) : (
          <>
            {list.rows.map((c) => (
              <ConversationRow
                key={c.id}
                conversation={c}
                shopName={shopsByKey[shopKey(c.platform, c.shop_id)]?.shop_name}
                active={c.id === activeId}
              />
            ))}
            {list.nextCursor && (
              <div className="flex justify-center p-3">
                {list.loadingMore ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                ) : (
                  <Button variant="ghost" size="sm" onClick={list.loadMore}>
                    {t('inbox.loadMore')}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
