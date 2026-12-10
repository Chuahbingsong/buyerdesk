import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePlus, Loader2, SendHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { chatApi } from '@/lib/api'
import QuickReplyPicker from './QuickReplyPicker'

function errorText(err, t) {
  // 501 = stub in /api; 404/405 = running plain `vite` without the functions.
  if ([501, 404, 405].includes(err?.status)) return t('chat.notImplemented')
  return err?.message ?? String(err)
}

export default function Composer({ conversationId }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const textareaRef = useRef(null)
  const fileRef = useRef(null)

  const autosize = (el) => {
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    try {
      // The new message arrives through the realtime messages channel once the
      // API has stored it, so nothing is appended locally here.
      await chatApi.send(conversationId, body)
      setText('')
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
    } catch (err) {
      toast.error(errorText(err, t))
    } finally {
      setSending(false)
    }
  }

  const onKeyDown = (e) => {
    // Enter sends on desktop; Shift+Enter or IME composition inserts a newline.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
      e.preventDefault()
      send()
    }
  }

  const insertQuickReply = (body) => {
    const el = textareaRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const next = text.slice(0, start) + body + text.slice(end)
    setText(next)
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      el.selectionStart = el.selectionEnd = start + body.length
      autosize(el)
    })
  }

  const onPickImage = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      await chatApi.upload(conversationId, file.name) // TODO: real upload + send image message
    } catch (err) {
      toast.error(errorText(err, t))
    }
  }

  return (
    <div className="pb-safe border-t bg-card">
      <div className="flex items-end gap-1 p-2">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPickImage} />
        <Button
          variant="ghost"
          size="icon"
          onClick={() => fileRef.current?.click()}
          aria-label={t('chat.sendImage')}
          title={t('chat.sendImage')}
        >
          <ImagePlus />
        </Button>
        <QuickReplyPicker onPick={insertQuickReply} />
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
          className="max-h-40 min-h-9 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-base leading-5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm"
        />
        <Button size="icon" onClick={send} disabled={!text.trim() || sending} aria-label={t('chat.send')}>
          {sending ? <Loader2 className="animate-spin" /> : <SendHorizontal />}
        </Button>
      </div>
    </div>
  )
}
