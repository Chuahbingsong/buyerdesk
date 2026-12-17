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

const REFRESH_MIN_MS = 30_000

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
 * - local DB first, then always the latest page from Shopee (picks up replies
 *   sent outside Buyerdesk); scrolling past local history pages older Shopee
 *   history via /api/chat?action=messages
 */
export function useMessages(conversationId) {
  const [state, setState] = useState(EMPTY)
  const idRef = useRef(conversationId)
  const stateRef = useRef(state)
  stateRef.current = state
  const lastRemoteRef = useRef(0)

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
      let rows = []
      try {
        const local = await fetchMessages(conversationId)
        rows = local.rows
        if (!active) return
        if (rows.length) {
          // Show what is stored right away; the platform page below fills gaps.
          setState((s) => ({ ...s, messages: rows.reduce(upsert, s.messages), olderCursor: local.olderCursor, loading: false, error: null }))
        } else {
          setState((s) => ({ ...s, olderCursor: local.olderCursor }))
        }
      } catch (error) {
        if (active) setState({ ...EMPTY, loading: false, error })
        return
      }

      // Always pull the latest page from the platform on open: replies sent in
      // Seller Centre / the Shopee app (and history from before Buyerdesk) are
      // only there. Stored rows are not rewritten; new ones also arrive via realtime.
      lastRemoteRef.current = Date.now()
      try {
        const r = await chatApi.messages(conversationId)
        if (!active) return
        setState((s) => ({
          ...s,
          messages: (r.messages ?? []).reduce(upsert, s.messages),
          remote: { offset: r.next_offset ?? null, done: !r.has_more },
          loading: false,
          error: null,
        }))
      } catch (err) {
        console.warn('[messages] platform refresh failed:', err.status ?? err.message)
        if (!active) return
        // With nothing stored, stop paging the platform; otherwise keep the old fallback.
        setState((s) => ({ ...s, loading: false, remote: rows.length ? s.remote : { offset: null, done: true } }))
      }
    })()

    // Coming back to the tab (e.g. after replying in Shopee): pull the latest
    // page again, at most every 30 s. Event-driven only — no interval.
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRemoteRef.current < REFRESH_MIN_MS) return
      lastRemoteRef.current = Date.now()
      chatApi
        .messages(conversationId)
        .then((r) => {
          if (active) setState((s) => ({ ...s, messages: (r.messages ?? []).reduce(upsert, s.messages) }))
        })
        .catch((err) => console.warn('[messages] refresh on focus failed:', err.status ?? err.message))
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisible)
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
