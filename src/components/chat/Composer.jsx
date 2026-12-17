import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ImagePlus, Package, Plus, ReceiptText, SendHorizontal, Smile, TicketPercent } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import QuickReplyPicker from './QuickReplyPicker'
import CardPicker from './CardPicker'
import StickerPicker from './StickerPicker'
import { prepareImage } from '@/lib/imageResize'
import { getBuyerOrder, loadBuyerOrders, useBuyerOrders } from '@/hooks/useBuyerOrders'
import { fillQuickReply, needsOrder } from '@/lib/quickReplyVars'

export const MAX_TEXT = 600 // Shopee per-message limit, also enforced server-side
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024 // Vercel request body limit is 4.5 MB
const MAX_PHOTOS = 9 // per pick; each is its own message

const charCount = (s) => [...s].length

/**
 * Sends are optimistic: the bubble appears immediately (owned by ChatPane),
 * so the box clears right away; failures show on the bubble with a retry.
 */
export default function Composer({ conversation, shopName, warnings = [], onSendText, onSendImage, onSendCard }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [cardTab, setCardTab] = useState(null) // 'orders' | 'products' | 'vouchers' | null
  const [stickersOpen, setStickersOpen] = useState(false)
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

  // Big phone photos (and iPhone HEIC) are shrunk to a JPEG first; see imageResize.js.
  const sendPhotos = async (files) => {
    const list = files.filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name ?? ''))
    if (!list.length) return
    if (list.length > MAX_PHOTOS) toast.warning(t('chat.tooManyPhotos', { count: MAX_PHOTOS }))
    for (const file of list.slice(0, MAX_PHOTOS)) {
      try {
        // One at a time so the photos arrive in the order picked.
        await onSendImage(await prepareImage(file, MAX_IMAGE_BYTES))
      } catch (err) {
        toast.error(err?.message === 'too_large' ? t('chat.imageTooLarge') : t('chat.imageType'))
      }
    }
  }

  const onPickImage = (e) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    sendPhotos(files)
  }

  // Pasting a screenshot into the message box sends it as a photo.
  const onPaste = (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
    if (!files.length) return
    e.preventDefault()
    sendPhotos(files)
  }

  const canSendCards = conversation?.platform === 'shopee'
  const openCards = (tab) => {
    setMenuOpen(false)
    if (!canSendCards) return toast.error(t('attach.shopeeOnly'))
    setCardTab(tab)
  }
  const openStickers = () => {
    setMenuOpen(false)
    if (!canSendCards) return toast.error(t('attach.shopeeOnly'))
    setStickersOpen(true)
  }
  const menuItem = (Icon, label, onClick) => (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent"
    >
      <Icon className="h-4 w-4 text-muted-foreground" />
      {label}
    </button>
  )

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
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={onPickImage} />
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('attach.menu')} title={t('attach.menu')}>
              <Plus />
            </Button>
          </PopoverTrigger>
          <PopoverContent side="top" align="start" className="w-48 p-1">
            {menuItem(ImagePlus, t('attach.photo'), () => {
              setMenuOpen(false)
              fileRef.current?.click()
            })}
            {menuItem(ReceiptText, t('attach.order'), () => openCards('orders'))}
            {menuItem(Package, t('attach.product'), () => openCards('products'))}
            {menuItem(TicketPercent, t('attach.voucher'), () => openCards('vouchers'))}
            {menuItem(Smile, t('attach.sticker'), openStickers)}
          </PopoverContent>
        </Popover>
        <Button
          variant="ghost"
          size="icon"
          className="hidden sm:inline-flex"
          onClick={() => fileRef.current?.click()}
          aria-label={t('chat.sendImage')}
          title={t('chat.sendImage')}
        >
          <ImagePlus />
        </Button>
        <QuickReplyPicker onPick={pickQuickReply} preview={preview} draft={text} />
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
            onPaste={onPaste}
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
      <CardPicker
        conversationId={conversation?.id}
        tab={cardTab}
        onTabChange={setCardTab}
        onClose={() => setCardTab(null)}
        onSend={(card) => onSendCard?.(card)}
      />
      <StickerPicker open={stickersOpen} onClose={() => setStickersOpen(false)} onSend={(card) => onSendCard?.(card)} />
    </div>
  )
}
