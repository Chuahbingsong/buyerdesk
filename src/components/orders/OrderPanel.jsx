import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Loader2, Package, PackageSearch, RefreshCw, Truck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { integrationsApi } from '@/lib/api'
import { formatDateTime } from '@/lib/time'

// One fetch per conversation per page load (MyStore Hub is a cross-project call).
const cache = new Map()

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

function OrderCard({ order: o }) {
  const { i18n } = useTranslation()
  return (
    <div className="space-y-2 rounded-lg border p-3 text-xs">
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

      <div className="flex items-center justify-between border-t pt-2">
        <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
          {o.tracking_number && (
            <>
              <Truck className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-mono">{o.tracking_number}</span>
            </>
          )}
        </span>
        <span className="shrink-0 font-semibold">{money(o.total_amount, o.currency)}</span>
      </div>
    </div>
  )
}

export default function OrderPanel({ conversation, shopName, onBack }) {
  const { t } = useTranslation()
  const id = conversation?.id
  const [state, setState] = useState({ orders: null, loading: false, error: null })

  const load = useCallback(
    async (force = false) => {
      if (!id) return
      if (!force && cache.has(id)) return setState({ orders: cache.get(id), loading: false, error: null })
      setState((s) => ({ ...s, loading: true, error: null }))
      try {
        const r = await integrationsApi.buyerOrders(id)
        cache.set(id, r.orders ?? [])
        setState({ orders: r.orders ?? [], loading: false, error: null })
      } catch (err) {
        setState({ orders: null, loading: false, error: err })
      }
    },
    [id],
  )

  useEffect(() => {
    setState({ orders: null, loading: false, error: null })
    load()
  }, [load])

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <header className="pt-safe flex-none border-b">
        <div className="flex h-14 items-center gap-2 px-2 lg:px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={onBack} aria-label={t('common.back')}>
            <ArrowLeft />
          </Button>
          <h2 className="flex-1 text-sm font-semibold">{t('orders.title')}</h2>
          {id && (
            <Button variant="ghost" size="icon" onClick={() => load(true)} disabled={state.loading} aria-label={t('inbox.refresh')}>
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
            <Button variant="outline" size="sm" onClick={() => load(true)}>
              {t('common.retry')}
            </Button>
          </div>
        ) : state.orders?.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">{t('orders.none')}</p>
        ) : (
          state.orders?.map((o) => <OrderCard key={o.order_number} order={o} />)
        )}
      </div>
    </div>
  )
}
