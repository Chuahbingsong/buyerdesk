import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { QUICK_REPLY_VARS } from '@/lib/quickReplyVars'

const LANGS = ['en', 'zh', 'ms']
const BLANK = { group_name: 'General', title: '', body: '', lang: 'en' }

/** initial: null = closed, {} = create, row = edit */
export default function QuickReplyDialog({ initial, groups, onClose, onSave }) {
  const { t } = useTranslation()
  const [values, setValues] = useState(BLANK)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (initial) setValues({ ...BLANK, ...initial })
  }, [initial])

  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }))

  // Insert {placeholder} at the cursor in the message box.
  const bodyRef = useRef(null)
  const insertVar = (name) => {
    const el = bodyRef.current
    const token = `{${name}}`
    const start = el?.selectionStart ?? values.body.length
    const end = el?.selectionEnd ?? values.body.length
    setValues((v) => ({ ...v, body: v.body.slice(0, start) + token + v.body.slice(end) }))
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      el.selectionStart = el.selectionEnd = start + token.length
    })
  }

  const submit = async (e) => {
    e.preventDefault()
    if (!values.title.trim() || !values.body.trim()) return
    setSaving(true)
    try {
      await onSave(values)
      toast.success(t('settings.saved'))
      onClose()
    } catch (err) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={!!initial} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{initial?.id ? t('settings.editQuickReply') : t('settings.addQuickReply')}</DialogTitle>
            <DialogDescription className="sr-only">{t('settings.quickReplies')}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[1fr,auto] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="qr-group">{t('settings.group')}</Label>
              <Input id="qr-group" list="qr-groups" value={values.group_name} onChange={set('group_name')} />
              <datalist id="qr-groups">
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qr-lang">{t('settings.lang')}</Label>
              <select
                id="qr-lang"
                value={values.lang}
                onChange={set('lang')}
                className="flex h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {LANGS.map((l) => (
                  <option key={l} value={l}>
                    {t(`langs.${l}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="qr-title">{t('settings.titleField')}</Label>
            <Input id="qr-title" required value={values.title} onChange={set('title')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="qr-body">{t('settings.body')}</Label>
            <Textarea id="qr-body" ref={bodyRef} required rows={5} value={values.body} onChange={set('body')} />
            <div className="flex flex-wrap gap-1.5">
              {QUICK_REPLY_VARS.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => insertVar(v)}
                  className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[11px] hover:bg-accent"
                >
                  {`{${v}}`}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t('settings.placeholdersHint')}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={saving}>
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
