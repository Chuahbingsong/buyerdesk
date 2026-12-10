import { useCallback, useEffect, useState } from 'react'
import { deleteQuickReply, fetchQuickReplies, saveQuickReply } from '@/lib/data'

// Module cache: the composer popover and Settings share one fetch per page load.
let cache = null
const listeners = new Set()
const publish = (rows) => {
  cache = rows
  listeners.forEach((fn) => fn(rows))
}

export function useQuickReplies({ enabled = true } = {}) {
  const [rows, setRows] = useState(cache)
  const [error, setError] = useState(null)

  useEffect(() => {
    listeners.add(setRows)
    return () => listeners.delete(setRows)
  }, [])

  const reload = useCallback(() => {
    setError(null)
    return fetchQuickReplies().then(publish).catch(setError)
  }, [])

  useEffect(() => {
    if (enabled && !cache) reload()
  }, [enabled, reload])

  const save = useCallback(async (values) => {
    const saved = await saveQuickReply(values)
    const list = cache ?? []
    const next = values.id ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved]
    publish(
      next.sort((a, b) => a.group_name.localeCompare(b.group_name) || a.sort - b.sort || a.title.localeCompare(b.title)),
    )
    return saved
  }, [])

  const remove = useCallback(async (id) => {
    await deleteQuickReply(id)
    publish((cache ?? []).filter((r) => r.id !== id))
  }, [])

  return { rows: rows ?? [], loading: rows === null && !error, error, reload, save, remove }
}
