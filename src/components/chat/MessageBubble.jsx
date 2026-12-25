import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Loader2, Package, ReceiptText, RotateCw, TicketPercent } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { formatClock } from '@/lib/time'
import { cn } from '@/lib/utils'
import { shopeeStickerUrl } from '@/lib/shopeeStickers'

// Images stay on the platform CDN; only URLs are stored in content.
export function messageImageUrl(m) {
  const c = m.content ?? {}
  return c.url ?? c.image_url ?? c.thumb_url ?? null
}

const PRODUCT_TYPES = new Set(['item', 'product', 'item_list', 'bundle_message', 'add_on_deal_item'])

function ImageThumb({ thumb, full }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="block">
        <img
          src={thumb}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="max-h-60 max-w-[220px] rounded-lg object-cover"
        />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[95vw] border-0 bg-transparent p-0 shadow-none sm:max-w-3xl">
          <DialogTitle className="sr-only">Image</DialogTitle>
          <DialogDescription className="sr-only">Full-size image</DialogDescription>
          <img src={full} alt="" referrerPolicy="no-referrer" className="max-h-[85vh] w-full rounded-lg object-contain" />
        </DialogContent>
      </Dialog>
    </>
  )
}

function ItemCard({ content, platform }) {
  const name = content.name ?? content.item_name ?? content.title
  const image = content.image_url ?? content.image ?? content.thumb_url
  const href =
    platform === 'shopee' && content.item_id && content.shop_id
      ? `https://shopee.com.my/product/${content.shop_id}/${content.item_id}`
      : null
  const Wrapper = href ? 'a' : 'div'
  return (
    <Wrapper
      {...(href ? { href, target: '_blank', rel: 'noreferrer noopener' } : {})}
      className="flex w-56 items-center gap-2 rounded-lg border bg-background p-2 text-foreground"
    >
      {image ? (
        <img src={image} alt="" referrerPolicy="no-referrer" className="h-12 w-12 shrink-0 rounded object-cover" />
      ) : (
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-muted">
          <Package className="h-5 w-5 text-muted-foreground" />
        </div>
      )}
      <div className="min-w-0 text-xs">
        <p className="line-clamp-2 font-medium">{name || 'Product'}</p>
        {content.price ? (
          <p className="font-medium text-primary">{content.price}</p>
        ) : (
          content.item_id && <p className="font-mono text-muted-foreground">#{String(content.item_id)}</p>
        )}
      </div>
    </Wrapper>
  )
}

function OrderCard({ content, t }) {
  return (
    <div className="flex w-56 items-center gap-2 rounded-lg border bg-background p-2 text-foreground">
      {content.image_url ? (
        <img src={content.image_url} alt="" referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 rounded object-cover" />
      ) : (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-muted">
          <ReceiptText className="h-5 w-5 text-muted-foreground" />
        </div>
      )}
      <div className="min-w-0 text-xs">
        <p className="font-medium">{t('chat.orderCard')}</p>
        <p className="truncate font-mono text-muted-foreground">{content.order_sn ?? '—'}</p>
        {content.item_name && <p className="truncate">{content.item_name}</p>}
        {content.total && <p className="text-muted-foreground">{content.total}</p>}
      </div>
    </div>
  )
}

function VoucherCard({ content, t }) {
  return (
    <div className="flex w-56 items-center gap-2 rounded-lg border border-dashed border-orange-300 bg-orange-50 p-2 text-foreground">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-orange-100">
        <TicketPercent className="h-5 w-5 text-orange-600" />
      </div>
      <div className="min-w-0 text-xs">
        <p className="truncate font-medium">{content.name || t('chat.voucherCard')}</p>
        {content.voucher_code && <p className="truncate font-mono">{String(content.voucher_code)}</p>}
        {content.detail && <p className="line-clamp-2 text-muted-foreground">{content.detail}</p>}
      </div>
    </div>
  )
}

function StickerImage({ url, label }) {
  const [broken, setBroken] = useState(false)
  if (broken) return <p className="text-sm italic opacity-70">[{label}]</p>
  return (
    <img
      src={url}
      alt={label}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className="h-24 w-24 object-contain"
    />
  )
}

function MessageBubble({ message: m, platform, onRetry }) {
  const { t, i18n } = useTranslation()

  if (m.from_role === 'system') {
    return (
      <div className="my-2 flex justify-center">
        <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{m.text}</span>
      </div>
    )
  }

  const mine = m.from_role === 'seller'
  const c = m.content ?? {}
  const type = m.message_type
  let body
  let bare = false // cards/images render without the coloured bubble padding

  if (type === 'text') {
    body = <p className="whitespace-pre-wrap break-words text-sm">{m.text ?? c.text ?? ''}</p>
  } else if (type === 'image' && messageImageUrl(m)) {
    bare = true
    body = <ImageThumb thumb={c.thumb_url ?? messageImageUrl(m)} full={c.url ?? c.image_url ?? messageImageUrl(m)} />
  } else if (type === 'sticker') {
    // Shopee sends only the ids; the picture is on Shopee's sticker CDN.
    const url =
      c.url ?? c.sticker_url ?? c.image_url ?? (platform === 'shopee' ? shopeeStickerUrl(c.sticker_package_id, c.sticker_id, c.region) : null)
    bare = Boolean(url)
    body = url ? (
      <StickerImage url={url} label={t('chat.sticker')} />
    ) : (
      <p className="text-sm italic opacity-70">[{t('chat.sticker')}]</p>
    )
  } else if (PRODUCT_TYPES.has(type)) {
    bare = true
    body = <ItemCard content={c} platform={platform} />
  } else if (type === 'order') {
    bare = true
    body = <OrderCard content={c} t={t} />
  } else if (type === 'voucher') {
    bare = true
    body = <VoucherCard content={c} t={t} />
  } else {
    body = (
      <p className="text-sm italic opacity-70">
        [{t('chat.unsupportedMessage')}] <span className="font-mono text-xs">{type}</span>
      </p>
    )
  }

  const failed = m.status === 'failed'

  return (
    <div className={cn('my-1 flex', mine ? 'justify-end' : 'justify-start')}>
      <div className={cn('flex max-w-[78%] flex-col', mine ? 'items-end' : 'items-start')}>
        <div className="flex items-center gap-1.5">
          {mine && failed && onRetry && (
            <button
              type="button"
              onClick={() => onRetry(m)}
              className="rounded-full p-1 text-destructive hover:bg-destructive/10"
              title={t('chat.retry')}
              aria-label={t('chat.retry')}
            >
              <RotateCw className="h-4 w-4" />
            </button>
          )}
          <div
            className={cn(
              bare ? '' : 'rounded-2xl px-3 py-2',
              !bare && (mine ? 'rounded-br-sm bg-primary text-primary-foreground' : 'rounded-bl-sm border bg-card'),
              m.status === 'sending' && 'opacity-70',
              failed && 'ring-1 ring-destructive',
            )}
          >
            {body}
          </div>
        </div>
        <span className="mt-0.5 flex items-center gap-1 px-1 text-[10px] text-muted-foreground">
          {formatClock(m.created_at, i18n.language)}
          {m.status === 'sending' && <Loader2 className="h-3 w-3 animate-spin" />}
          {failed && (
            <span className="flex items-center gap-0.5 text-destructive">
              <AlertCircle className="h-3 w-3" />
              {t('chat.failed')}
              {c.send_error === 'no_order' ? ` (${t('chat.noOrderToStart')})` : c.send_error ? ` (${c.send_error})` : ''}
            </span>
          )}
        </span>
      </div>
    </div>
  )
}

export default memo(MessageBubble)
