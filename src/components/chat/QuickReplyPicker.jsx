import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Loader2, Settings2, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useQuickReplies } from '@/hooks/useQuickReplies'

/** preview(body) → text shown under each title (placeholders filled where known). */
export default function QuickReplyPicker({ onPick, preview = (b) => b, disabled }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // Fetched on first open only, then cached for the page load.
  const { rows, loading } = useQuickReplies({ enabled: open })

  const q = query.trim().toLowerCase()
  const filtered = q
    ? rows.filter((r) => `${r.group_name} ${r.title} ${r.body}`.toLowerCase().includes(q))
    : rows
  const groups = filtered.reduce((acc, r) => {
    ;(acc[r.group_name] ??= []).push(r)
    return acc
  }, {})

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" disabled={disabled} aria-label={t('chat.quickReplies')} title={t('chat.quickReplies')}>
          <Zap />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 p-0">
        <div className="border-b p-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('chat.searchQuickReplies')} autoFocus />
        </div>
        <div className="max-h-72 overflow-y-auto p-1">
          {loading ? (
            <div className="flex justify-center p-4">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="p-4 text-center text-sm text-muted-foreground">{t('chat.noQuickReplies')}</p>
          ) : (
            Object.entries(groups).map(([group, items]) => (
              <div key={group} className="py-1">
                <p className="px-2 py-1 text-[11px] font-semibold uppercase text-muted-foreground">{group}</p>
                {items.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      onPick(r.body)
                      setOpen(false)
                      setQuery('')
                    }}
                    className="w-full rounded-md px-2 py-1.5 text-left hover:bg-accent"
                  >
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{r.title}</span>
                      <span className="ml-auto shrink-0 rounded bg-muted px-1 text-[10px] uppercase text-muted-foreground">
                        {r.lang}
                      </span>
                    </div>
                    <p className="line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">{preview(r.body)}</p>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        <div className="border-t p-1">
          <Link
            to="/settings"
            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Settings2 className="h-3.5 w-3.5" />
            {t('chat.manageQuickReplies')}
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  )
}
