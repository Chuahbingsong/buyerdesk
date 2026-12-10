import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Loader2, LogOut, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import QuickReplyDialog from '@/components/settings/QuickReplyDialog'
import { useQuickReplies } from '@/hooks/useQuickReplies'
import { useAuth } from '@/lib/auth'
import { LANGUAGES } from '@/i18n'
import { cn } from '@/lib/utils'

function Section({ title, action, children }) {
  return (
    <section className="rounded-xl border bg-card shadow-card">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  )
}

export default function SettingsPage() {
  const { t, i18n } = useTranslation()
  const { user, signOut } = useAuth()
  const qr = useQuickReplies()
  const [editing, setEditing] = useState(null)

  const groups = [...new Set(qr.rows.map((r) => r.group_name))]

  const onDelete = async (row) => {
    if (!window.confirm(t('settings.confirmDelete', { title: row.title }))) return
    try {
      await qr.remove(row.id)
      toast.success(t('settings.deleted'))
    } catch (err) {
      toast.error(err.message)
    }
  }

  return (
    <div className="min-h-dvh">
      <header className="pt-safe sticky top-0 z-10 border-b bg-card">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-2">
          <Button variant="ghost" size="icon" asChild aria-label={t('common.back')}>
            <Link to="/">
              <ArrowLeft />
            </Link>
          </Button>
          <h1 className="text-lg font-semibold">{t('settings.title')}</h1>
        </div>
      </header>

      <div className="pb-safe mx-auto max-w-2xl space-y-4 p-4">
        <Section
          title={t('settings.quickReplies')}
          action={
            <Button size="sm" onClick={() => setEditing({})}>
              <Plus />
              {t('common.add')}
            </Button>
          }
        >
          {qr.loading ? (
            <div className="flex justify-center p-4">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : qr.error ? (
            <div className="space-y-2 text-center">
              <p className="text-sm text-destructive">{t('common.loadFailed')}</p>
              <Button variant="outline" size="sm" onClick={qr.reload}>
                {t('common.retry')}
              </Button>
            </div>
          ) : qr.rows.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground">{t('settings.noQuickReplies')}</p>
          ) : (
            <div className="space-y-4">
              {groups.map((g) => (
                <div key={g}>
                  <p className="mb-1 text-[11px] font-semibold uppercase text-muted-foreground">{g}</p>
                  <ul className="divide-y rounded-lg border">
                    {qr.rows
                      .filter((r) => r.group_name === g)
                      .map((r) => (
                        <li key={r.id} className="flex items-start gap-2 p-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium">{r.title}</span>
                              <span className="rounded bg-muted px-1 text-[10px] uppercase text-muted-foreground">{r.lang}</span>
                            </div>
                            <p className="line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">{r.body}</p>
                          </div>
                          <Button variant="ghost" size="icon" onClick={() => setEditing(r)} aria-label={t('common.edit')}>
                            <Pencil />
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => onDelete(r)} aria-label={t('common.delete')}>
                            <Trash2 className="text-destructive" />
                          </Button>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title={t('settings.notifications')}>
          <label className="flex items-center justify-between gap-4">
            <span className="text-sm">
              {t('settings.pushToggle')}
              <span className="block text-xs text-muted-foreground">{t('common.comingSoon')}</span>
            </span>
            {/* TODO: subscribe via PushManager + /api/integrations?action=push_subscribe */}
            <Switch disabled checked={false} />
          </label>
        </Section>

        <Section title={t('settings.language')}>
          <div className="flex gap-2">
            {LANGUAGES.map((l) => (
              <Button
                key={l.code}
                variant="outline"
                size="sm"
                className={cn(i18n.resolvedLanguage === l.code && 'border-primary bg-primary/10 text-primary')}
                onClick={() => i18n.changeLanguage(l.code)}
              >
                {l.label}
              </Button>
            ))}
          </div>
        </Section>

        <Section title={t('settings.account')}>
          <div className="flex items-center justify-between gap-4">
            <p className="truncate text-sm text-muted-foreground">{t('settings.signedInAs', { email: user?.email })}</p>
            <Button variant="outline" onClick={signOut}>
              <LogOut />
              {t('settings.logout')}
            </Button>
          </div>
        </Section>
      </div>

      <QuickReplyDialog initial={editing} groups={groups} onClose={() => setEditing(null)} onSave={qr.save} />
    </div>
  )
}
