import { memo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { formatListTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import BuyerAvatar from './BuyerAvatar'
import PlatformBadge from './PlatformBadge'

function ConversationRow({ conversation: c, shopName, active }) {
  const { t, i18n } = useTranslation()
  const unread = c.unread_count > 0

  return (
    <Link
      to={`/chat/${c.id}`}
      className={cn(
        'flex gap-3 border-b px-3 py-3 transition-colors hover:bg-accent/60',
        active && 'bg-primary/5 hover:bg-primary/10',
      )}
    >
      <BuyerAvatar name={c.buyer_name} src={c.buyer_avatar} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className={cn('truncate text-sm', unread ? 'font-semibold' : 'font-medium')}>
            {c.buyer_name || t('inbox.unknownBuyer')}
          </span>
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
            {formatListTime(c.last_message_at, t, i18n.language)}
          </span>
        </div>
        <div className="mt-1 flex">
          <PlatformBadge platform={c.platform} shopName={shopName} />
        </div>
        <div className="mt-1 flex items-center gap-2">
          <p className={cn('truncate text-xs', unread ? 'text-foreground' : 'text-muted-foreground')}>
            {c.last_message_from === 'seller' && <span className="text-muted-foreground">↩ </span>}
            {c.last_message_text || ''}
          </p>
          {unread && (
            <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-semibold text-destructive-foreground">
              {c.unread_count > 99 ? '99+' : c.unread_count}
            </span>
          )}
        </div>
      </div>
    </Link>
  )
}

export default memo(ConversationRow)
