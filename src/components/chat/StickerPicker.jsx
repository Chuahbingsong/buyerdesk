import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SHOPEE_STICKER_PACKS, shopeeStickerUrl } from '@/lib/shopeeStickers'
import { cn } from '@/lib/utils'

/** Shopee's own sticker packs. Tapping a sticker sends it and closes the picker. */
export default function StickerPicker({ open, onClose, onSend, region = 'MY' }) {
  const { t } = useTranslation()
  const [packId, setPackId] = useState(SHOPEE_STICKER_PACKS[0].id)
  const pack = SHOPEE_STICKER_PACKS.find((p) => p.id === packId) ?? SHOPEE_STICKER_PACKS[0]

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-3 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('attach.stickersTitle')}</DialogTitle>
          <DialogDescription>{t('attach.stickersHint')}</DialogDescription>
        </DialogHeader>

        <div className="flex gap-1 overflow-x-auto border-b pb-2">
          {SHOPEE_STICKER_PACKS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPackId(p.id)}
              aria-pressed={p.id === pack.id}
              className={cn(
                'h-11 w-11 shrink-0 rounded-md p-1 hover:bg-accent',
                p.id === pack.id && 'bg-accent ring-1 ring-primary',
              )}
            >
              <img
                src={shopeeStickerUrl(p.id, 'icon', region)}
                alt=""
                referrerPolicy="no-referrer"
                className="h-full w-full object-contain"
              />
            </button>
          ))}
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-4 gap-2 overflow-y-auto">
          {pack.stickers.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                onSend({ kind: 'sticker', sticker_package_id: pack.id, sticker_id: id, display: {} })
                onClose()
              }}
              className="aspect-square rounded-md p-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              aria-label={t('attach.sendSticker')}
            >
              <img
                src={shopeeStickerUrl(pack.id, id, region)}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                className="h-full w-full object-contain"
              />
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
