import { useTranslation } from 'react-i18next'
import { ArrowLeft, Check, Copy, Loader2, Package, PackageSearch, RefreshCw, Send, Truck } from 'lucide-react'
import { orderCard } from '@/components/chat/CardPicker'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useBuyerOrders } from '@/hooks/useBuyerOrders'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'

function money(amount, currency) {
  if (amount == null) return '—'
  const n = Number(amount)
  if (!Number.isFinite(n)) return String(amount)
  try {
    return new Intl.NumberFormat('en-MY', { style: 'currency', currency: currency || 'MYR' }).format(n)
  } catch {
    return `${currency ?? ''} ${n.toFixed(2)}`.trim()
  }
}

async function copy(text, t) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(t('orders.copied'))
  } catch {
    toast.error(t('orders.copyFailed'))
  }
}

// Tapping a card picks the order that {order_number} / {tracking_number} in
// quick replies use. The newest order is picked until you tap another.
function OrderCard({ order: o, selected, showPick, onSelect, onSend }) {
  const { t, i18n } = useTranslation()
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onSelect()
        }
      }}
      className={cn(
        'cursor-pointer space-y-2 rounded-lg border p-3 text-xs outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
        selected ? 'border-primary bg-primary/5' : 'hover:bg-accent/50',
      )}
    >
      {showPick && selected && (
        <p className="flex items-center gap-1 text-[10px] font-medium text-primary">
          <Check className="h-3 w-3" />
          {t('orders.usedInReplies')}
        </p>
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-mono font-semibold">{o.order_number}</p>
          <p className="text-muted-foreground">{formatDateTime(o.created_at, i18n.language)}</p>
        </div>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase">{o.status ?? '—'}</span>
      </div>

      <ul className="space-y-1.5">
        {(o.items ?? []).map((it, i) => (
          <li key={i} className="flex gap-2">
            {it.image_url ? (
              <img src={it.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 rounded object-cover" />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-muted">
                <Package className="h-4 w-4 text-muted-foreground" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2">{it.name}</p>
              {it.variation && <p className="truncate text-muted-foreground">{it.variation}</p>}
            </div>
            <p className="shrink-0 text-muted-foreground">×{it.quantity}</p>
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between gap-2 border-t pt-2">
        <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
          <Truck className="h-3.5 w-3.5 shrink-0" />
          {o.tracking_number ? (
            <>
              <span className="truncate font-mono">{o.tracking_number}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  copy(o.tracking_number, t)
                }}
                className="shrink-0 rounded p-0.5 hover:bg-muted"
                aria-label={t('orders.copyTracking')}
                title={t('orders.copyTracking')}
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <span className="truncate">{t('orders.noTracking')}</span>
          )}
        </span>
        <span className="shrink-0 font-semibold">{money(o.total_amount, o.currency)}</span>
      </div>
      {o.shipping_method && <p className="truncate text-muted-foreground">{o.shipping_method}</p>}
      {onSend && (
        <Button
          size="sm"
          variant="outline"
          className="h-8 w-full"
          onClick={(e) => {
            e.stopPropagation()
            onSend()
          }}
        >
          <Send className="h-3.5 w-3.5" />
          {t('orders.sendToBuyer')}
        </Button>
      )}
    </div>
  )
}

export default function OrderPanel({ conversation, shopName, onBack, onSendOrder }) {
  const { t } = useTranslation()
  const id = conversation?.id
  const state = useBuyerOrders(id)
  // Order cards can only be sent in Shopee chats for now.
  const canSend = conversation?.platform === 'shopee' && Boolean(onSendOrder)
  const send = (o) => {
    if (!onSendOrder(orderCard(o))) toast.error(t('orders.sendFailed'))
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <header className="pt-safe flex-none border-b">
        <div className="flex h-14 items-center gap-2 px-2 lg:px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={onBack} aria-label={t('common.back')}>
            <ArrowLeft />
          </Button>
          <h2 className="flex-1 text-sm font-semibold">{t('orders.title')}</h2>
          {id && (
            <Button variant="ghost" size="icon" onClick={state.reload} disabled={state.loading} aria-label={t('inbox.refresh')}>
              <RefreshCw className={state.loading ? 'animate-spin' : ''} />
            </Button>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {conversation && (
          <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 rounded-lg border p-3 text-xs">
            <dt className="text-muted-foreground">{t('orders.buyer')}</dt>
            <dd className="truncate">{conversation.buyer_name || '—'}</dd>
            <dt className="text-muted-foreground">{t('orders.buyerId')}</dt>
            <dd className="truncate font-mono">{conversation.buyer_id || '—'}</dd>
            <dt className="text-muted-foreground">{t('orders.shop')}</dt>
            <dd className="truncate">{shopName || conversation.shop_id}</dd>
          </dl>
        )}

        {!conversation ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center text-muted-foreground">
            <PackageSearch className="h-8 w-8 opacity-50" />
            <p className="text-sm">{t('orders.placeholder')}</p>
          </div>
        ) : state.loading && !state.orders ? (
          <div className="flex justify-center p-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : state.error ? (
          <div className="space-y-2 text-center">
            <p className="text-sm text-destructive">{t('orders.loadFailed')}</p>
            <Button variant="outline" size="sm" onClick={state.reload}>
              {t('common.retry')}
            </Button>
          </div>
        ) : state.orders?.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">{t('orders.none')}</p>
        ) : (
          state.orders?.map((o) => (
            <OrderCard
              key={o.order_number}
              order={o}
              selected={state.current?.order_number === o.order_number}
              showPick={state.orders.length > 1}
              onSelect={() => state.select(o.order_number)}
              onSend={canSend ? () => send(o) : undefined}
            />
          ))
        )}
      </div>
    </div>
  )
}
