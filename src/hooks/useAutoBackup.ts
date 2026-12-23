import { useEffect } from 'react'
import { setDbChangeListener } from '../lib/db/database'
import { notifyDbChanged, maybeAutoBackup } from '../lib/backup/autoBackup'

// Attiva l'auto-backup (Fase 2). Montato dalla vista autenticata (ChatLayout):
//  - conta le modifiche al DB (notifyDbChanged) via il listener di saveMessage;
//  - valuta un eventuale auto-backup quando la tab torna in primo piano
//    (visibilitychange/focus) e una volta al mount.
// Le condizioni vere (opt-in, chiave, soglia, intervallo) le decide maybeAutoBackup;
// qui c'è solo l'aggancio agli eventi. Nessun timer aggressivo.
export function useAutoBackup(): void {
  useEffect(() => {
    setDbChangeListener(notifyDbChanged)

    const onFocus = () => {
      if (document.visibilityState === 'visible') void maybeAutoBackup()
    }
    document.addEventListener('visibilitychange', onFocus)
    window.addEventListener('focus', onFocus)

    // Valutazione iniziale (es. dopo il login, se erano maturate le condizioni).
    void maybeAutoBackup()

    return () => {
      setDbChangeListener(null)
      document.removeEventListener('visibilitychange', onFocus)
      window.removeEventListener('focus', onFocus)
    }
  }, [])
}
