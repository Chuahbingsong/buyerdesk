import { Loader2 } from 'lucide-react'

export default function FullScreenSpinner({ label }) {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 text-muted-foreground">
      <Loader2 className="h-6 w-6 animate-spin" />
      {label && <p className="text-sm">{label}</p>}
    </div>
  )
}
