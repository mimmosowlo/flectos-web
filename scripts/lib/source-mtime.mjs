// Mtime più recente dei sorgenti, in modo RICORSIVO.
//
// Perché non basta `statSync('src').mtimeMs`: modificare un file annidato non
// aggiorna l'mtime della directory `src`. Un controllo basato sulla directory
// lascia passare una build stantia (controesempio riprodotto in revisione).
import { readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

// Directory che non fanno parte dei sorgenti da confrontare.
const SALTA = new Set(['node_modules', 'dist', '.git', '.wrangler', '.cache', '.turbo', '.robolectric'])

/** Mtime (ms) del file più recente sotto i percorsi indicati. 0 se vuoto. */
export function newestSourceMtimeMs(root, percorsi) {
  let max = 0
  const visita = (percorso) => {
    let st
    try {
      st = statSync(percorso)
    } catch {
      return // percorso assente: ignorato, non è un errore di build
    }
    if (st.isDirectory()) {
      let voci
      try {
        voci = readdirSync(percorso)
      } catch {
        return
      }
      for (const voce of voci) {
        if (SALTA.has(voce)) continue
        visita(resolve(percorso, voce))
      }
      return
    }
    if (st.isFile() && st.mtimeMs > max) max = st.mtimeMs
  }
  for (const rel of percorsi) visita(resolve(root, rel))
  return Math.round(max)
}
