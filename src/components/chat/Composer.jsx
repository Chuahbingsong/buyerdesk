import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ImagePlus, SendHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import QuickReplyPicker from './QuickReplyPicker'
import { getBuyerOrder, loadBuyerOrders, useBuyerOrders } from '@/hooks/useBuyerOrders'
import { fillQuickReply, needsOrder } from '@/lib/quickReplyVars'

export const MAX_TEXT = 600 // Shopee per-message limit, also enforced server-side
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024 // Vercel request body limit is 4.5 MB
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif']

const charCount = (s) => [...s].length

/**
 * Sends are optimistic: the bubble appears immediately (owned by ChatPane),
 * so the box clears right away; failures show on the bubble with a retry.
 */
export default function Composer({ conversation, shopName, warnings = [], onSendText, onSendImage }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const textareaRef = useRef(null)
  const fileRef = useRef(null)

  const count = charCount(text.trim())
  const tooLong = count > MAX_TEXT

  const autosize = (el) => {
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  const send = () => {
    const body = text.trim()
    if (!body || tooLong) return
    onSendText(body)
    setText('')
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
  }

  const onKeyDown = (e) => {
    // Enter sends on desktop; Shift+Enter or IME composition inserts a newline.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
      e.preventDefault()
      send()
    }
  }

  // Same store as the order panel; no extra fetch (the panel loads it).
  const { current: order } = useBuyerOrders(conversation?.id, { autoLoad: false })
  const preview = (body) => fillQuickReply(body, { conversation, shopName, order }).text

  const pickQuickReply = async (body) => {
    let pickedOrder = order
    if (needsOrder(body) && conversation?.id) {
      await loadBuyerOrders(conversation.id).catch(() => {})
      pickedOrder = getBuyerOrder(conversation.id)
    }
    const { text: filled, missing } = fillQuickReply(body, { conversation, shopName, order: pickedOrder })
    insertQuickReply(filled)
    if (missing.length) toast.warning(t('chat.quickReplyMissing', { fields: missing.map((v) => `{${v}}`).join(', ') }))
  }

  const insertQuickReply = (body) => {
    const el = textareaRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    setText((cur) => cur.slice(0, start) + body + cur.slice(end))
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      el.selectionStart = el.selectionEnd = start + body.length
      autosize(el)
    })
  }

  const onPickImage = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!IMAGE_TYPES.includes(file.type)) return toast.error(t('chat.imageType'))
    if (file.size > MAX_IMAGE_BYTES) return toast.error(t('chat.imageTooLarge'))
    onSendImage(file)
  }

  return (
    <div className="pb-safe border-t bg-card">
      {warnings.length > 0 && (
        <div className="space-y-1 border-b bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t(`chat.warnings.${w}`)}
            </p>
          ))}
        </div>
      )}
      <div className="flex items-end gap-1 p-2">
        <input ref={fileRef} type="file" accept={IMAGE_TYPES.join(',')} className="hidden" onChange={onPickImage} />
        <Button
          variant="ghost"
          size="icon"
          onClick={() => fileRef.current?.click()}
          aria-label={t('chat.sendImage')}
          title={t('chat.sendImage')}
        >
          <ImagePlus />
        </Button>
        <QuickReplyPicker onPick={pickQuickReply} preview={preview} />
        <div className="relative flex-1">
          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              autosize(e.target)
            }}
            onKeyDown={onKeyDown}
            placeholder={t('chat.placeholder')}
            aria-invalid={tooLong}
            className={cn(
              'block max-h-40 min-h-9 w-full resize-none rounded-md border border-input bg-background px-3 py-2 pr-14 text-base leading-5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm',
              tooLong && 'border-destructive focus-visible:ring-destructive',
            )}
          />
          {count > 0 && (
            <span
              className={cn(
                'pointer-events-none absolute bottom-1.5 right-2 text-[10px] tabular-nums',
                tooLong ? 'font-semibold text-destructive' : 'text-muted-foreground',
              )}
            >
              {count}/{MAX_TEXT}
            </span>
          )}
        </div>
        <Button size="icon" onClick={send} disabled={!text.trim() || tooLong} aria-label={t('chat.send')}>
          <SendHorizontal />
        </Button>
      </div>
    </div>
  )
}
