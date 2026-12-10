import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { compareConversations, conversationMatches, fetchConversations } from '@/lib/data'

const EMPTY = { rows: [], nextCursor: null, loading: true, loadingMore: false, error: null }

/**
 * Paginated conversation list + ONE realtime channel (conversations INSERT/UPDATE).
 * The channel is opened once per mount and is not re-created on filter changes;
 * incoming rows are matched against the current filter client-side.
 *
 * onRealtimeRow(row) is called for every realtime row, so the caller can keep a
 * conversation that is open but not in the loaded list up to date.
 */
export function useConversations(filter, { onRealtimeRow } = {}) {
  const [state, setState] = useState(EMPTY)
  const filterRef = useRef(filter)
  const requestRef = useRef(0)
  const onRowRef = useRef(onRealtimeRow)
  onRowRef.current = onRealtimeRow

  const filterKey = JSON.stringify(filter)

  // First page whenever the filter changes.
  useEffect(() => {
    filterRef.current = filter
    const req = ++requestRef.current
    setState(EMPTY)
    fetchConversations(filter)
      .then(({ rows, nextCursor }) => {
        if (req !== requestRef.current) return
        setState({ rows, nextCursor, loading: false, loadingMore: false, error: null })
      })
      .catch((error) => {
        if (req !== requestRef.current) return
        setState({ ...EMPTY, loading: false, error })
      })
  }, [filterKey]) // eslint-disable-line react-hooks/exhaustive-deps -- filterKey is the serialized filter

  const stateRef = useRef(state)
  stateRef.current = state

  const loadMore = useCallback(() => {
    const s = stateRef.current
    if (!s.nextCursor || s.loadingMore || s.loading) return
    const req = requestRef.current
    stateRef.current = { ...s, loadingMore: true } // guard against a second call before re-render
    setState((cur) => ({ ...cur, loadingMore: true }))
    fetchConversations(filterRef.current, s.nextCursor)
      .then(({ rows, nextCursor }) => {
        if (req !== requestRef.current) return
        setState((cur) => {
          const seen = new Set(cur.rows.map((r) => r.id))
          return {
            ...cur,
            rows: [...cur.rows, ...rows.filter((r) => !seen.has(r.id))],
            nextCursor,
            loadingMore: false,
          }
        })
      })
      .catch((error) => req === requestRef.current && setState((cur) => ({ ...cur, loadingMore: false, error })))
  }, [])

  // Realtime: single channel for the whole session of this hook.
  useEffect(() => {
    const apply = (row) => {
      onRowRef.current?.(row)
      setState((s) => {
        if (s.loading) return s
        const idx = s.rows.findIndex((r) => r.id === row.id)
        if (!conversationMatches(row, filterRef.current)) {
          return idx === -1 ? s : { ...s, rows: s.rows.filter((r) => r.id !== row.id) }
        }
        // A row sorting after the last loaded one will arrive via pagination instead.
        const last = s.rows[s.rows.length - 1]
        if (idx === -1 && s.nextCursor && last && compareConversations(row, last) > 0) return s
        const rows = idx === -1 ? [...s.rows, row] : s.rows.map((r) => (r.id === row.id ? { ...r, ...row } : r))
        return { ...s, rows: rows.sort(compareConversations) }
      })
    }

    const channel = supabase
      .channel('conversations-feed')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversations' }, (p) => apply(p.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations' }, (p) => apply(p.new))
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  /** Local-only patch (e.g. clear unread badge when a chat is opened). */
  const patchLocal = useCallback((id, patch) => {
    setState((s) => ({ ...s, rows: s.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }))
  }, [])

  return { ...state, loadMore, patchLocal }
}
