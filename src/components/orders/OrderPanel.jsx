import { useTranslation } from 'react-i18next'
import { ArrowLeft, PackageSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'

// Placeholder. Later: POST /api/integrations?action=buyer_orders, which asks
// MyStore Hub (server-to-server) for this buyer's recent orders.
export default function OrderPanel({ conversation, shopName, onBack }) {
  const { t } = useTranslation()

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <header className="pt-safe flex-none border-b">
        <div className="flex h-14 items-center gap-2 px-2 lg:px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={onBack} aria-label={t('common.back')}>
            <ArrowLeft />
          </Button>
          <h2 className="text-sm font-semibold">{t('orders.title')}</h2>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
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
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center text-muted-foreground">
          <PackageSearch className="h-8 w-8 opacity-50" />
          <p className="text-sm">{t('orders.placeholder')}</p>
          <p className="text-xs">{t('common.comingSoon')}</p>
        </div>
      </div>
    </div>
  )
}
