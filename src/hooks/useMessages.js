import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchMessages } from '@/lib/data'
import { chatApi } from '@/lib/api'

const EMPTY = {
  messages: [],
  olderCursor: null, // local DB keyset cursor
  remote: { offset: null, done: false }, // Shopee history paging once the DB runs out
  loading: true,
  loadingOlder: false,
  error: null,
}

const byTime = (a, b) => (a.created_at === b.created_at ? (a.id < b.id ? -1 : 1) : a.created_at < b.created_at ? -1 : 1)

function upsert(list, row) {
  const idx = list.findIndex((m) => m.id === row.id)
  if (idx !== -1) return list.map((m) => (m.id === row.id ? { ...m, ...row } : m)).sort(byTime)
  return [...list, row].sort(byTime)
}

const oldestPlatformId = (messages) => messages.find((m) => !String(m.message_id).startsWith('local:'))?.message_id

/**
 * Messages for the OPEN conversation only:
 * - one realtime channel filtered by conversation_uuid, removed on switch/unmount
 * - local DB first; if the chat has no local messages, or the user scrolls past
 *   local history, page older history from Shopee via /api/chat?action=messages
 */
export function useMessages(conversationId) {
  const [state, setState] = useState(EMPTY)
  const idRef = useRef(conversationId)
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    idRef.current = conversationId
    setState(conversationId ? EMPTY : { ...EMPTY, loading: false })
    if (!conversationId) return

    let active = true
    const apply = (row) => {
      if (!active || row.conversation_uuid !== conversationId) return
      setState((s) => ({ ...s, messages: upsert(s.messages, row) }))
    }

    // Subscribe before the first fetch so nothing inserted in between is missed.
    const filter = `conversation_uuid=eq.${conversationId}`
    const channel = supabase
      .channel(`messages-${conversationId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter }, (p) => apply(p.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter }, (p) => apply(p.new))
      .subscribe()

    ;(async () => {
      try {
        const { rows, olderCursor } = await fetchMessages(conversationId)
        let remote = { offset: null, done: false }
        let fetched = rows
        if (rows.length === 0) {
          // Nothing stored yet: pull the latest page from the platform.
          try {
            const r = await chatApi.messages(conversationId)
            fetched = r.messages ?? []
            remote = { offset: r.next_offset ?? null, done: !r.has_more }
          } catch (err) {
            console.warn('[messages] backfill failed:', err.status ?? err.message)
            remote = { offset: null, done: true }
          }
        }
        if (!active) return
        setState((s) => ({
          ...s,
          messages: fetched.reduce(upsert, s.messages),
          olderCursor,
          remote,
          loading: false,
          error: null,
        }))
      } catch (error) {
        if (active) setState({ ...EMPTY, loading: false, error })
      }
    })()

    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [conversationId])

  const loadOlder = useCallback(async () => {
    const s = stateRef.current
    if (s.loading || s.loadingOlder) return
    const id = idRef.current
    const fromDb = Boolean(s.olderCursor)
    if (!fromDb && s.remote.done) return

    stateRef.current = { ...s, loadingOlder: true } // guard against a second call before re-render
    setState((cur) => ({ ...cur, loadingOlder: true }))
    try {
      if (fromDb) {
        const { rows, olderCursor } = await fetchMessages(id, s.olderCursor)
        if (id !== idRef.current) return
        setState((cur) => ({ ...cur, messages: rows.reduce(upsert, cur.messages), olderCursor, loadingOlder: false }))
      } else {
        const before = s.remote.offset ?? oldestPlatformId(s.messages)
        const r = await chatApi.messages(id, before)
        if (id !== idRef.current) return
        setState((cur) => {
          const added = (r.messages ?? []).filter((m) => !cur.messages.some((x) => x.id === m.id))
          const nextOffset = r.next_offset ?? null
          const done = !r.has_more || nextOffset === before || (added.length === 0 && !nextOffset)
          return {
            ...cur,
            messages: (r.messages ?? []).reduce(upsert, cur.messages),
            remote: { offset: nextOffset, done },
            loadingOlder: false,
          }
        })
      }
    } catch (error) {
      if (id !== idRef.current) return
      console.warn('[messages] load older failed:', error.status ?? error.message)
      // Stop paging the platform after a failure; the user can reopen the chat to retry.
      setState((cur) => ({ ...cur, loadingOlder: false, remote: fromDb ? cur.remote : { ...cur.remote, done: true } }))
    }
  }, [])

  /** Optimistic/local changes (sending bubbles, API responses). */
  const upsertLocal = useCallback((row) => setState((s) => ({ ...s, messages: upsert(s.messages, row) })), [])
  const removeLocal = useCallback(
    (id) => setState((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== id) })),
    [],
  )

  const hasOlder = Boolean(state.olderCursor) || !state.remote.done
  return { ...state, hasOlder, loadOlder, upsertLocal, removeLocal }
}
