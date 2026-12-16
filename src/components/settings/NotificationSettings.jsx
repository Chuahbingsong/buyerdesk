import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BellRing, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { fetchAlertSettings, saveAlertSettings } from '@/lib/data'
import { disablePush, enablePush, getSubscription, isIosNeedsInstall, isPushSupported, sendTestPush } from '@/lib/push'

const MINUTE_OPTIONS = [5, 10, 15, 30, 60, 120]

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

export default function NotificationSettings() {
  const { t } = useTranslation()

  // ---------- this device ----------
  // 'loading' | 'on' | 'off' | 'unsupported' | 'ios' | 'denied'
  const [device, setDevice] = useState('loading')
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    if (!isPushSupported()) return setDevice(isIosNeedsInstall() ? 'ios' : 'unsupported')
    if (Notification.permission === 'denied') return setDevice('denied')
    getSubscription()
      .then((sub) => setDevice(sub ? 'on' : 'off'))
      .catch(() => setDevice('off'))
  }, [])

  const toggleDevice = async (on) => {
    setBusy(true)
    try {
      if (on) {
        const r = await enablePush()
        if (r.ok) {
          setDevice('on')
          toast.success(t('notify.enabled'))
        } else if (r.reason === 'denied') {
          setDevice('denied')
        } else {
          toast.error(t(`notify.errors.${r.reason}`))
        }
      } else {
        await disablePush()
        setDevice('off')
      }
    } finally {
      setBusy(false)
    }
  }

  const test = async () => {
    setTesting(true)
    try {
      const r = await sendTestPush()
      const devices = r?.devices ?? []
      const mine = devices.find((d) => d.thisDevice)
      if (devices.length === 0) toast.error(t('notify.noDevices'))
      else if (mine && !mine.ok) toast.error(t('notify.testFailed', { reason: mine.reason || mine.statusCode || '?' }))
      else toast.success(t('notify.testSent', { ok: devices.filter((d) => d.ok).length, total: devices.length }))
    } catch (err) {
      toast.error(t('notify.testFailed', { reason: err.message }))
    } finally {
      setTesting(false)
    }
  }

  // ---------- unreplied alert (shared by all devices) ----------
  const [alert, setAlert] = useState(null)
  const [alertError, setAlertError] = useState(null)
  useEffect(() => {
    fetchAlertSettings().then(setAlert).catch(setAlertError)
  }, [])

  const saveAlert = async (patch) => {
    const prev = alert
    setAlert((a) => ({ ...a, ...patch }))
    try {
      setAlert(await saveAlertSettings(patch))
      toast.success(t('settings.saved'))
    } catch (err) {
      setAlert(prev)
      toast.error(err.message)
    }
  }

  const deviceHint =
    device === 'unsupported'
      ? t('notify.unsupported')
      : device === 'ios'
        ? t('notify.iosInstall')
        : device === 'denied'
          ? t('notify.denied')
          : t('notify.deviceHint')

  return (
    <div className="space-y-4">
      <Row title={t('notify.thisDevice')} hint={deviceHint}>
        {device === 'loading' || busy ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : (
          <Switch
            checked={device === 'on'}
            disabled={!['on', 'off'].includes(device)}
            onCheckedChange={toggleDevice}
            aria-label={t('notify.thisDevice')}
          />
        )}
      </Row>

      {device === 'on' && (
        <Button variant="outline" size="sm" onClick={test} disabled={testing}>
          {testing ? <Loader2 className="animate-spin" /> : <BellRing />}
          {t('notify.sendTest')}
        </Button>
      )}

      <div className="space-y-3 border-t pt-4">
        {alertError ? (
          <p className="text-sm text-destructive">{t('notify.settingsMissing')}</p>
        ) : !alert ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : (
          <>
            <Row title={t('notify.unrepliedTitle')} hint={t('notify.unrepliedHint')}>
              <Switch
                checked={alert.unreplied_alert_enabled}
                onCheckedChange={(v) => saveAlert({ unreplied_alert_enabled: v })}
                aria-label={t('notify.unrepliedTitle')}
              />
            </Row>
            <Row title={t('notify.waitTime')}>
              <select
                value={alert.unreplied_alert_minutes}
                disabled={!alert.unreplied_alert_enabled}
                onChange={(e) => saveAlert({ unreplied_alert_minutes: Number(e.target.value) })}
                className="flex h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
              >
                {[...new Set([...MINUTE_OPTIONS, alert.unreplied_alert_minutes])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <option key={m} value={m}>
                      {t('notify.minutes', { count: m })}
                    </option>
                  ))}
              </select>
            </Row>
          </>
        )}
      </div>
    </div>
  )
}
