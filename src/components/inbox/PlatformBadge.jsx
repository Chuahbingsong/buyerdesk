import { PLATFORM_META } from '@/lib/platforms'
import { cn } from '@/lib/utils'

export default function PlatformBadge({ platform, shopName, className }) {
  const meta = PLATFORM_META[platform] ?? { label: platform, className: 'bg-muted text-muted-foreground' }
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center truncate rounded px-1.5 py-0.5 text-[10px] font-medium leading-none',
        meta.className,
        className,
      )}
    >
      {meta.label}
      {shopName && <span className="truncate opacity-80">&nbsp;· {shopName}</span>}
    </span>
  )
}
