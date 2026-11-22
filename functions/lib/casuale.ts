// Sorgente di casualità CRITTOGRAFICA per i percorsi che non devono essere
// prevedibili (FL-61).
//
// Il difetto non era una riga sbagliata ma una proprietà mancante: il jitter del
// push-tick mescolava le pubkey con `Math.random()`. Il mescolamento esiste per
// UNLINKABILITY — un osservatore dei relay non deve poter correlare l'ordine dei
// poll con l'utente — e un PRNG non crittografico (quello di `Math.random`, un
// xorshift nello stato del motore JS) è **prevedibile**: chi lo osserva abbastanza
// a lungo ne ricostruisce lo stato e anticipa la permutazione. La difesa era
// dichiarata nel commento e assente nella sostanza.
//
// Stessa famiglia, stesso giro di fix: gli id di sottoscrizione (`'dm' + …`,
// `'px' + …`) sono stringhe che finiscono sui relay. Se sono prevedibili, un
// relay può riconoscere due sottoscrizioni dello stesso client, o collegare un
// poll all'utente che l'ha causato: sono metadati, cioè quello che il jitter
// cercava di proteggere.
//
// Cosa NON si tocca, di proposito: `src/lib/nostr/profile.ts` usa `Math.random()`
// per il ritardo di un retry. Quello è un anti-thundering-herd, non un segreto:
// un attaccante che lo prevede non ottiene niente. Cambiare anche lì sarebbe
// rumore che rende più difficile vedere dove la casualità conta davvero.
import type { Env } from './db'

/** Intero uniforme in `[0, maxEsclusivo)`, da WebCrypto. */
export function interoCasuale(maxEsclusivo: number): number {
  if (maxEsclusivo <= 1) return 0
  const buf = new Uint32Array(1)
  // Il `%` introduce un bias trascurabile con 32 bit di entropia (dell'ordine di
  // 2^-32 relativo, contro i ~200 elementi mescolati qui): non vale un rejection
  // sampling che complicherebbe la funzione senza cambiare niente di osservabile.
  crypto.getRandomValues(buf)
  return buf[0] % maxEsclusivo
}

/**
 * Suffisso casuale per un id di sottoscrizione: `lunghezza` caratteri da un
 * alfabeto base36. Stessa forma di `Math.random().toString(36).slice(2, 10)`, ma
 * da WebCrypto.
 */
export function suffissoCasuale(lunghezza: number): string {
  const alfabeto = '0123456789abcdefghijklmnopqrstuvwxyz'
  let out = ''
  for (let i = 0; i < lunghezza; i++) out += alfabeto[interoCasuale(alfabeto.length)]
  return out
}

/**
 * Mescola in place (Fisher-Yates). `casuale` è iniettabile per il test: la
 * proprietà da verificare è che la sorgente di PRODUZIONE sia WebCrypto, e senza
 * un parametro non ci sarebbe modo di distinguerla da `Math.random`.
 */
export function mescola<T>(elementi: T[], casuale: (n: number) => number = interoCasuale): T[] {
  for (let i = elementi.length - 1; i > 0; i--) {
    const j = casuale(i + 1)
    ;[elementi[i], elementi[j]] = [elementi[j], elementi[i]]
  }
  return elementi
}

export type { Env }
