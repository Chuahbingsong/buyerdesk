import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchMessages } from '@/lib/data'

const EMPTY = { messages: [], olderCursor: null, loading: true, loadingOlder: false, error: null }

const byTime = (a, b) => (a.created_at === b.created_at ? (a.id < b.id ? -1 : 1) : a.created_at < b.created_at ? -1 : 1)

function upsert(list, row) {
  const idx = list.findIndex((m) => m.id === row.id)
  if (idx !== -1) return list.map((m) => (m.id === row.id ? { ...m, ...row } : m))
  return [...list, row].sort(byTime)
}

/**
 * Messages for the OPEN conversation only. Opens a realtime channel filtered by
 * conversation_uuid and removes it when the conversation changes or unmounts.
 */
export function useMessages(conversationId) {
  const [state, setState] = useState(EMPTY)
  const idRef = useRef(conversationId)

  useEffect(() => {
    idRef.current = conversationId
    setState(conversationId ? EMPTY : { ...EMPTY, loading: false })
    if (!conversationId) return

    let active = true
    const apply = (row) => {
      if (!active || row.conversation_uuid !== conversationId) return
      setState((s) => ({ ...s, messages: upsert(s.messages, row) }))
    }

    // Subscribe before the first fetch so nothing inserted in between is missed;
    // upsert() de-duplicates by id.
    const filter = `conversation_uuid=eq.${conversationId}`
    const channel = supabase
      .channel(`messages-${conversationId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter }, (p) => apply(p.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter }, (p) => apply(p.new))
      .subscribe()

    fetchMessages(conversationId)
      .then(({ rows, olderCursor }) => {
        if (!active) return
        setState((s) => ({
          messages: rows.reduce(upsert, s.messages),
          olderCursor,
          loading: false,
          loadingOlder: false,
          error: null,
        }))
      })
      .catch((error) => active && setState({ ...EMPTY, loading: false, error }))

    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [conversationId])

  const stateRef = useRef(state)
  stateRef.current = state

  const loadOlder = useCallback(() => {
    const s = stateRef.current
    if (!s.olderCursor || s.loadingOlder || s.loading) return
    const id = idRef.current
    stateRef.current = { ...s, loadingOlder: true } // guard against a second call before re-render
    setState((cur) => ({ ...cur, loadingOlder: true }))
    fetchMessages(id, s.olderCursor)
      .then(({ rows, olderCursor }) => {
        if (id !== idRef.current) return
        setState((cur) => ({ ...cur, messages: rows.reduce(upsert, cur.messages), olderCursor, loadingOlder: false }))
      })
      .catch((error) => id === idRef.current && setState((cur) => ({ ...cur, loadingOlder: false, error })))
  }, [])

  return { ...state, loadOlder }
}
