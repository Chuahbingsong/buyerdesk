import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Package, ReceiptText, Search, TicketPercent } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useBuyerOrders } from '@/hooks/useBuyerOrders'
import { cardsApi } from '@/lib/api'
import { formatDateTime } from '@/lib/time'

export function money(amount, currency = 'MYR') {
  if (amount == null || amount === '') return null
  const n = Number(amount)
  if (!Number.isFinite(n)) return String(amount)
  try {
    return new Intl.NumberFormat('en-MY', { style: 'currency', currency: currency || 'MYR' }).format(n)
  } catch {
    return `${currency ?? ''} ${n.toFixed(2)}`.trim()
  }
}

function Thumb({ src, icon: Icon = Package }) {
  return src ? (
    <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-12 w-12 shrink-0 rounded object-cover" />
  ) : (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-muted">
      <Icon className="h-5 w-5 text-muted-foreground" />
    </div>
  )
}

function Row({ thumb, children, onSend, disabled }) {
  const { t } = useTranslation()
  return (
    <li className="flex items-center gap-2 rounded-lg border p-2 text-xs">
      {thumb}
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
      <Button size="sm" onClick={onSend} disabled={disabled}>
        {t('attach.send')}
      </Button>
    </li>
  )
}

const Center = ({ children }) => <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">{children}</div>
const Spinner = () => (
  <Center>
    <Loader2 className="h-5 w-5 animate-spin" />
  </Center>
)

function OrdersTab({ conversationId, onSend }) {
  const { t, i18n } = useTranslation()
  const { orders, loading, error, reload } = useBuyerOrders(conversationId)
  if (loading && !orders) return <Spinner />
  if (error)
    return (
      <Center>
        <p className="text-destructive">{t('orders.loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={reload}>
          {t('common.retry')}
        </Button>
      </Center>
    )
  if (!orders?.length) return <Center>{t('orders.none')}</Center>
  return (
    <ul className="space-y-2">
      {orders.map((o) => {
        const first = o.items?.[0]
        const total = money(o.total_amount, o.currency)
        return (
          <Row
            key={o.order_number}
            thumb={<Thumb src={first?.image_url} icon={ReceiptText} />}
            onSend={() => onSend(orderCard(o))}
          >
            <p className="flex items-center gap-2">
              <span className="truncate font-mono font-semibold">{o.order_number}</span>
              <span className="shrink-0 rounded bg-muted px-1 text-[10px] uppercase">{o.status ?? '—'}</span>
            </p>
            {first && <p className="line-clamp-1">{first.name}</p>}
            <p className="text-muted-foreground">
              {formatDateTime(o.created_at, i18n.language)}
              {total ? ` · ${total}` : ''}
            </p>
          </Row>
        )
      })}
    </ul>
  )
}

function ProductsTab({ conversationId, onSend }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [state, setState] = useState({ loading: true, products: [], error: null, note: null })
  const seq = useRef(0)

  useEffect(() => {
    const n = ++seq.current
    setState((s) => ({ ...s, loading: true, error: null }))
    const timer = setTimeout(() => {
      cardsApi
        .products(conversationId, query.trim())
        .then((r) => n === seq.current && setState({ loading: false, products: r?.products ?? [], error: null, note: r?.note ?? null }))
        .catch((error) => n === seq.current && setState({ loading: false, products: [], error, note: null }))
    }, query ? 300 : 0)
    return () => clearTimeout(timer)
  }, [conversationId, query])

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('attach.searchProducts')} className="pl-8" autoFocus />
      </div>
      {state.loading ? (
        <Spinner />
      ) : state.error ? (
        <Center>
          <p className="text-destructive">{t('attach.productsFailed')}</p>
        </Center>
      ) : state.note === 'shop_not_in_mystorehub' ? (
        <Center>{t('attach.shopNotInHub')}</Center>
      ) : state.products.length === 0 ? (
        <Center>{t('attach.noProducts')}</Center>
      ) : (
        <ul className="space-y-2">
          {state.products.map((p) => {
            const price = money(p.price)
            return (
              <Row
                key={p.item_id}
                thumb={<Thumb src={p.image_url} />}
                onSend={() =>
                  onSend({ kind: 'item', item_id: p.item_id, display: { name: p.name, image_url: p.image_url ?? '', price: price ?? '' } })
                }
              >
                <p className="line-clamp-2 font-medium">{p.name}</p>
                <p className="text-muted-foreground">
                  {price ?? '—'}
                  {p.stock != null ? ` · ${t('attach.stock', { count: p.stock })}` : ''}
                </p>
              </Row>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// Vouchers are read from Shopee each time the tab opens (always current).
function VouchersTab({ conversationId, onSend }) {
  const { t, i18n } = useTranslation()
  const [state, setState] = useState({ loading: true, vouchers: [], error: null })
  const load = () => {
    setState({ loading: true, vouchers: [], error: null })
    cardsApi
      .vouchers(conversationId)
      .then((r) => setState({ loading: false, vouchers: r?.vouchers ?? [], error: null }))
      .catch((error) => setState({ loading: false, vouchers: [], error }))
  }
  useEffect(load, [conversationId])

  if (state.loading) return <Spinner />
  if (state.error)
    return (
      <Center>
        <p className="text-destructive">{t('attach.vouchersFailed')}</p>
        <Button variant="outline" size="sm" onClick={load}>
          {t('common.retry')}
        </Button>
      </Center>
    )
  if (!state.vouchers.length) return <Center>{t('attach.noVouchers')}</Center>
  return (
    <ul className="space-y-2">
      {state.vouchers.map((v) => (
        <Row
          key={v.voucher_id}
          thumb={<Thumb icon={TicketPercent} />}
          disabled={!v.code}
          onSend={() =>
            onSend({
              kind: 'voucher',
              voucher_id: v.voucher_id,
              voucher_code: v.code,
              display: { name: v.name, detail: v.detail ?? '', end: v.end ?? '' },
            })
          }
        >
          <p className="flex items-center gap-2">
            <span className="truncate font-medium">{v.name}</span>
            {v.status === 'upcoming' && (
              <span className="shrink-0 rounded bg-amber-100 px-1 text-[10px] text-amber-800">{t('attach.upcoming')}</span>
            )}
          </p>
          {v.code && <p className="font-mono">{v.code}</p>}
          {v.detail && <p className="text-muted-foreground">{v.detail}</p>}
          {v.end && <p className="text-muted-foreground">{t('attach.until', { date: formatDateTime(v.end, i18n.language) })}</p>}
        </Row>
      ))}
    </ul>
  )
}

/** tab: 'orders' | 'products' | 'vouchers' | null (closed). onSend(card) sends and closes. */
/** The 'order' card for an order row from useBuyerOrders (also used by the order panel). */
export function orderCard(o) {
  const first = o.items?.[0]
  const count = (o.items ?? []).reduce((n, it) => n + (Number(it.quantity) || 0), 0)
  return {
    kind: 'order',
    order_sn: o.order_number,
    display: {
      item_name: first?.name ?? '',
      image_url: first?.image_url ?? '',
      total: money(o.total_amount, o.currency) ?? '',
      status: o.status ?? '',
      item_count: count ? String(count) : '',
    },
  }
}

export default function CardPicker({ conversationId, tab, onTabChange, onClose, onSend }) {
  const { t } = useTranslation()
  const send = (card) => {
    onSend(card)
    onClose()
  }
  return (
    <Dialog open={Boolean(tab)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('attach.title')}</DialogTitle>
          <DialogDescription>{t('attach.hint')}</DialogDescription>
        </DialogHeader>
        <Tabs value={tab ?? 'orders'} onValueChange={onTabChange} className="flex min-h-0 flex-1 flex-col">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="orders">{t('attach.orders')}</TabsTrigger>
            <TabsTrigger value="products">{t('attach.products')}</TabsTrigger>
            <TabsTrigger value="vouchers">{t('attach.vouchers')}</TabsTrigger>
          </TabsList>
          <div className="mt-3 min-h-[12rem] flex-1 overflow-y-auto">
            {conversationId && (
              <>
                <TabsContent value="orders" className="mt-0">
                  <OrdersTab conversationId={conversationId} onSend={send} />
                </TabsContent>
                <TabsContent value="products" className="mt-0">
                  <ProductsTab conversationId={conversationId} onSend={send} />
                </TabsContent>
                <TabsContent value="vouchers" className="mt-0">
                  <VouchersTab conversationId={conversationId} onSend={send} />
                </TabsContent>
              </>
            )}
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
