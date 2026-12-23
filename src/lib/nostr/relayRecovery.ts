// Recupero rapido dei relay dell'utente rimasti scollegati.
//
// SimplePool non riconnette da solo: un relay che rifiuta la connessione (un 429
// di rate limit, un 503, una rete che balla) restava fuori fino al giro periodico
// di ChatLayout, ogni 5 minuti. Per tutto quel tempo i messaggi pubblicati solo
// su quel relay non arrivavano: e' quello che la prova e2e del gruppo piccolo
// mostrava, con un membro fermo a 1 relay su 4.
//
// Qui solo la decisione, pura e verificabile: QUALI relay sono giu' e QUANDO
// riprovare. L'attesa cresce (15s, 30s, 60s, 2 min) per non insistere su un
// relay che sta limitando proprio noi, e si azzera appena tornano tutti su.
// Finiti i gradini ci si ferma: un relay morto per davvero lo ritenta gia' il giro
// periodico dei 5 minuti, e riaprire TUTTE le sottoscrizioni (anche sui relay
// sani) ogni pochi minuti per sempre era solo carico in piu'.

import { normalizeURL } from 'nostr-tools/utils'

export const RECOVERY_STEPS_MS = [15_000, 30_000, 60_000, 120_000] as const

/** Attesa prima del tentativo numero `attempt` (0 = il primo). */
export function recoveryDelay(attempt: number): number {
  return RECOVERY_STEPS_MS[Math.min(Math.max(0, attempt), RECOVERY_STEPS_MS.length - 1)]
}

/** Relay dell'utente non connessi nel pool. Il pool indicizza per normalizeURL. */
export function relayGiu(relays: readonly string[], status: Map<string, boolean>): string[] {
  return relays.filter((url) => status.get(normalizeURL(url)) !== true)
}

/**
 * Stato del recupero: a ogni controllo dice se riaprire ADESSO.
 * - tutti su: si azzera;
 * - qualcuno giu' per la prima volta: si pianifica il primo tentativo (non
 *   subito: appena dopo il login i relay sono ancora in apertura);
 * - scadenza raggiunta: riapri, e pianifica il successivo con attesa piu' lunga.
 */
export class RelayRecovery {
  private attempt = 0
  private nextAt = 0

  check(downCount: number, now: number): boolean {
    if (downCount === 0) {
      this.attempt = 0
      this.nextAt = 0
      return false
    }
    if (this.nextAt === 0) {
      this.nextAt = now + recoveryDelay(this.attempt)
      return false
    }
    if (now < this.nextAt) return false
    this.attempt++
    // Ultimo gradino usato: niente altri tentativi finche' non tornano tutti su.
    this.nextAt = this.attempt >= RECOVERY_STEPS_MS.length ? Number.POSITIVE_INFINITY : now + recoveryDelay(this.attempt)
    return true
  }
}
