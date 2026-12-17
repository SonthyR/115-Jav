import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type PlayerBookmark = {
  id: string
  time: number
  label: string
}

type BookmarksState = {
  byMovie: Record<string, PlayerBookmark[]>
  add: (movieId: number, time: number, label: string) => void
  remove: (movieId: number, id: string) => void
  clear: (movieId: number) => void
}

export const usePlayerBookmarks = create<BookmarksState>()(
  persist(
    set => ({
      byMovie: {},
      add: (movieId, time, label) =>
        set(state => {
          const key = String(movieId)
          const existing = state.byMovie[key] ?? []
          // Avoid duplicate bookmarks within 2 seconds of an existing one.
          if (existing.some(item => Math.abs(item.time - time) < 2)) return state
          const next = [
            ...existing,
            { id: `${Date.now()}-${Math.round(time)}`, time, label }
          ].toSorted((a, b) => a.time - b.time)
          return { byMovie: { ...state.byMovie, [key]: next } }
        }),
      remove: (movieId, id) =>
        set(state => {
          const key = String(movieId)
          const next = (state.byMovie[key] ?? []).filter(item => item.id !== id)
          return { byMovie: { ...state.byMovie, [key]: next } }
        }),
      clear: movieId =>
        set(state => {
          const next = { ...state.byMovie }
          delete next[String(movieId)]
          return { byMovie: next }
        })
    }),
    { name: 'miyabi-player-bookmarks' }
  )
)
