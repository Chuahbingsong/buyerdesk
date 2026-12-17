import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Sunrise } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { fetchStoreAlertSettings, saveStoreAlertSettings } from '@/lib/data'
import { sendTestSummary } from '@/lib/push'

// Store alerts (low stock, returns/refunds, bad reviews, morning summary).
// Shared by every device; sent by /api/cron?action=store_alerts.

const SELECT =
  'flex h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50'

function Row({ title, hint, children }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm">
        {title}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      {children}
    </div>
  )
}

export default function StoreAlertSettings() {
  const { t } = useTranslation()
  const [s, setS] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [threshold, setThreshold] = useState('')
  const [sending, setSending] = useState(false)

  useEffect(() => {
    fetchStoreAlertSettings()
      .then((v) => {
        setS(v)
        setThreshold(String(v.low_stock_threshold))
      })
      .catch(setLoadError)
  }, [])

  const save = async (patch) => {
    const prev = s
    setS((a) => ({ ...a, ...patch }))
    try {
      const next = await saveStoreAlertSettings(patch)
      setS(next)
      setThreshold(String(next.low_stock_threshold))
      toast.success(t('settings.saved'))
    } catch (err) {
      setS(prev)
      setThreshold(String(prev.low_stock_threshold))
      toast.error(err.message)
    }
  }

  const saveThreshold = () => {
    const n = Number(threshold)
    if (!Number.isInteger(n) || n < 0 || n > 9999) {
      setThreshold(String(s.low_stock_threshold))
      return toast.error(t('storeAlerts.badThreshold'))
    }
    if (n !== s.low_stock_threshold) save({ low_stock_threshold: n })
  }

  const testSummary = async () => {
    setSending(true)
    try {
      const r = await sendTestSummary()
      if (r?.skipped === 'no-devices') toast.error(t('notify.noDevices'))
      else toast.success(t('storeAlerts.summarySent', { count: r?.delivered ?? 0 }))
    } catch (err) {
      toast.error(t('storeAlerts.summaryFailed', { reason: err.message }))
    } finally {
      setSending(false)
    }
  }

  if (loadError) return <p className="text-sm text-destructive">{t('storeAlerts.settingsMissing')}</p>
  if (!s) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{t('storeAlerts.intro')}</p>

      <Row title={t('storeAlerts.lowStock')} hint={t('storeAlerts.lowStockHint')}>
        <Switch
          checked={s.low_stock_enabled}
          onCheckedChange={(v) => save({ low_stock_enabled: v })}
          aria-label={t('storeAlerts.lowStock')}
        />
      </Row>
      <Row title={t('storeAlerts.threshold')}>
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          max={9999}
          className="h-9 w-20"
          value={threshold}
          disabled={!s.low_stock_enabled}
          onChange={(e) => setThreshold(e.target.value)}
          onBlur={saveThreshold}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>

      <Row title={t('storeAlerts.summary')} hint={t('storeAlerts.summaryHint')}>
        <Switch
          checked={s.morning_summary_enabled}
          onCheckedChange={(v) => save({ morning_summary_enabled: v })}
          aria-label={t('storeAlerts.summary')}
        />
      </Row>
      <Row title={t('storeAlerts.summaryTime')}>
        <select
          className={SELECT}
          value={s.morning_summary_hour}
          disabled={!s.morning_summary_enabled}
          onChange={(e) => save({ morning_summary_hour: Number(e.target.value) })}
        >
          {Array.from({ length: 24 }, (_, h) => (
            <option key={h} value={h}>
              {`${String(h).padStart(2, '0')}:00`}
            </option>
          ))}
        </select>
      </Row>
      <Button variant="outline" size="sm" onClick={testSummary} disabled={sending}>
        {sending ? <Loader2 className="animate-spin" /> : <Sunrise />}
        {t('storeAlerts.sendSummary')}
      </Button>

      <Row title={t('storeAlerts.returns')} hint={t('storeAlerts.returnsHint')}>
        <Switch
          checked={s.returns_enabled}
          onCheckedChange={(v) => save({ returns_enabled: v })}
          aria-label={t('storeAlerts.returns')}
        />
      </Row>

      <Row title={t('storeAlerts.reviews')} hint={t('storeAlerts.reviewsHint')}>
        <Switch
          checked={s.bad_reviews_enabled}
          onCheckedChange={(v) => save({ bad_reviews_enabled: v })}
          aria-label={t('storeAlerts.reviews')}
        />
      </Row>
      <Row title={t('storeAlerts.stars')}>
        <select
          className={SELECT}
          value={s.bad_review_max_stars}
          disabled={!s.bad_reviews_enabled}
          onChange={(e) => save({ bad_review_max_stars: Number(e.target.value) })}
        >
          {[1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              {t('storeAlerts.starsOption', { count: n })}
            </option>
          ))}
        </select>
      </Row>
    </div>
  )
}
