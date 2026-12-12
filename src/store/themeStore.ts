import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type Theme = 'light' | 'dark'

interface ThemeStore {
  theme: Theme
  // true = l'utente ha scelto il tema a mano → il tema di sistema viene ignorato.
  // false/assente = si segue il sistema operativo (anche live).
  isManual: boolean
  toggleTheme: () => void
  setTheme: (t: Theme) => void
  /** Allinea il tema al sistema operativo SENZA marcarlo come scelta manuale. */
  syncSystemTheme: (t: Theme) => void
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#000000' : '#F9FAFB')
}

export const useThemeStore = create<ThemeStore>()(
  persist(
    (set) => ({
      theme: 'light',
      isManual: false,
      toggleTheme: () =>
        set((s) => {
          const next: Theme = s.theme === 'light' ? 'dark' : 'light'
          applyTheme(next)
          return { theme: next, isManual: true }
        }),
      setTheme: (t) => {
        applyTheme(t)
        set({ theme: t, isManual: true })
      },
      syncSystemTheme: (t) => {
        applyTheme(t)
        set({ theme: t }) // isManual resta invariato
      },
    }),
    { name: 'nostr-theme' },
  ),
)

// --- Aggancio al tema di sistema -------------------------------------------
// Alla prima visita (nessuna scelta manuale, isManual falso/assente) il tema
// segue il sistema operativo e si aggiorna LIVE se cambia (es. modalità notte
// automatica alle 20:00), finché l'utente non tocca il toggle.
// matchMedia è puramente locale: nessuna richiesta di rete, zero impatto privacy.
// Gli utenti già esistenti hanno solo { theme } salvato (isManual assente →
// falso): vengono agganciati al sistema, com'è l'intento di questa modifica.
// La classe .dark per il primo paint la mette già l'anti-FOUC in main.tsx.
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const mql = window.matchMedia('(prefers-color-scheme: dark)')
  const sync = () => {
    const { isManual, syncSystemTheme } = useThemeStore.getState()
    if (!isManual) syncSystemTheme(mql.matches ? 'dark' : 'light')
  }
  sync()
  mql.addEventListener('change', sync)
}
