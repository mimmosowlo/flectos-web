// Registry dei re-hydrate degli store cifrati at-rest.
//
// Gli store zustand persistiti che usano encryptedStorage non possono decifrare i
// propri dati all'import (la DB key non è ancora disponibile: arriva solo dopo il
// login / restore). Ogni store registra qui la propria funzione di rehydrate; quando
// la DB key diventa disponibile (o viene azzerata al logout) keys.ts chiama
// flushDbKeyReady() per far ri-caricare/svuotare gli store.
//
// Modulo isolato (non importa keys né gli store) per evitare cicli di import.
type Rehydrator = () => void

const rehydrators = new Set<Rehydrator>()

export function registerRehydrate(fn: Rehydrator): () => void {
  rehydrators.add(fn)
  return () => { rehydrators.delete(fn) }
}

export function flushDbKeyReady(): void {
  for (const fn of rehydrators) {
    try {
      fn()
    } catch {
      /* un rehydrate fallito non deve bloccare gli altri */
    }
  }
}
