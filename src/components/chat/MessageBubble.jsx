import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatClock } from '@/lib/time'
import { cn } from '@/lib/utils'

// Images stay on the platform CDN; only the URL is stored in content.
// TODO: confirm the exact key per platform once sync is implemented.
export function messageImageUrl(m) {
  const c = m.content ?? {}
  return c.url ?? c.image_url ?? c.thumb_url ?? null
}

function MessageBubble({ message: m }) {
  const { t, i18n } = useTranslation()

  if (m.from_role === 'system') {
    return (
      <div className="my-2 flex justify-center">
        <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{m.text}</span>
      </div>
    )
  }

  const mine = m.from_role === 'seller'
  const imageUrl = m.message_type === 'image' ? messageImageUrl(m) : null

  let body
  if (imageUrl) {
    body = (
      <a href={imageUrl} target="_blank" rel="noreferrer noopener">
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="max-h-64 max-w-[240px] rounded-lg object-cover"
        />
      </a>
    )
  } else if (m.text) {
    body = <p className="whitespace-pre-wrap break-words text-sm">{m.text}</p>
  } else {
    body = <p className="text-sm italic opacity-70">{t('chat.unsupported', { type: m.message_type })}</p>
  }

  return (
    <div className={cn('my-1 flex', mine ? 'justify-end' : 'justify-start')}>
      <div className={cn('flex max-w-[78%] flex-col', mine ? 'items-end' : 'items-start')}>
        <div
          className={cn(
            imageUrl ? 'p-1' : 'px-3 py-2',
            'rounded-2xl',
            mine ? 'rounded-br-sm bg-primary text-primary-foreground' : 'rounded-bl-sm border bg-card',
          )}
        >
          {body}
        </div>
        <span className="mt-0.5 px-1 text-[10px] text-muted-foreground">
          {formatClock(m.created_at, i18n.language)}
          {m.status === 'sending' && ` · ${t('chat.sending')}`}
          {m.status === 'failed' && <span className="text-destructive"> · {t('chat.failed')}</span>}
        </span>
      </div>
    </div>
  )
}

export default memo(MessageBubble)
