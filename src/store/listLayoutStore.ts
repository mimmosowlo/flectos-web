import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// Layout delle sezioni della lista conversazioni: stato collasso e ordine
// (Gruppi / Chat private). Persistito in locale così resta tra le sessioni.
export type SectionId = 'groups' | 'private'

interface ListLayoutState {
  collapsed: Record<SectionId, boolean>
  order: SectionId[]
  toggleCollapsed: (id: SectionId) => void
  moveSection: (id: SectionId, direction: 'up' | 'down') => void
}

export const useListLayoutStore = create<ListLayoutState>()(
  persist(
    (set) => ({
      collapsed: { groups: false, private: false },
      order: ['groups', 'private'],
      toggleCollapsed: (id) =>
        set((s) => ({ collapsed: { ...s.collapsed, [id]: !s.collapsed[id] } })),
      moveSection: (id, direction) =>
        set((s) => {
          const idx = s.order.indexOf(id)
          const target = direction === 'up' ? idx - 1 : idx + 1
          if (idx < 0 || target < 0 || target >= s.order.length) return s
          const order = [...s.order]
          ;[order[idx], order[target]] = [order[target], order[idx]]
          return { order }
        }),
    }),
    { name: 'nostr-list-layout' }
  )
)
