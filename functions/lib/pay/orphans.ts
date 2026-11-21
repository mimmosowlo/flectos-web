// Rete di sicurezza degli incassi orfani: phoenixd dice "pagato", ma la riga che
// lo aspettava non c'è più o non lo riconosce. Vedi migrations/0017.
//
// Perché una TABELLA e non una riga di log. Un incasso che non trova la sua riga
// è una perdita di denaro: va contata e chiusa a mano. Un log che nessuno
// rilegge non è una rete di sicurezza, è la stessa perdita silenziosa con una
// riga in più.

import type { Service } from './services'

export interface OrphanPayment {
  /** paymentHash phoenixd: chiave naturale, rende l'inserimento idempotente. */
  paymentHash: string
  receivedSat: number
  externalId: string | null
  /** Dedotti dall'externalId, quando è interpretabile. */
  service?: Service | 'nip05'
  pubkeyHex?: string
  /** NIP-05: il nome atteso. */
  name?: string
  tier?: string
  /** Esito del settle che l'ha scartato: 'ignored' o 'unknown'. */
  result: string
  now: number
}

/**
 * Registra un incasso che il settle non ha potuto accreditare.
 *
 * INSERT OR IGNORE sulla PK `payment_hash`: un webhook ritentato aggiorna la
 * stessa riga invece di accumulare duplicati.
 *
 * L'errore NON viene inghiottito. Su un incasso reale una scrittura fallita in
 * silenzio è peggio di un 500: il webhook di phoenixd ritenta (e il giro
 * successivo del cron riprova), quindi l'eccezione che risale è il meccanismo
 * che tiene viva la rete.
 */
export async function recordOrphanPayment(db: D1Database, orphan: OrphanPayment): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO orphan_payments
         (payment_hash, received_sat, external_id, service, pubkey_hex, name, tier, result, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM payment_reconciliation WHERE payment_hash=? AND credited_at IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM nip05_settled_payments WHERE payment_hash=?)`,
    )
    .bind(
      orphan.paymentHash,
      orphan.receivedSat,
      orphan.externalId,
      orphan.service ?? null,
      orphan.pubkeyHex ?? null,
      orphan.name ?? null,
      orphan.tier ?? null,
      orphan.result,
      orphan.now,
      orphan.paymentHash,
      orphan.paymentHash,
    )
    .run()
}

// TODO(riconciliazione orfani): un cron best-effort che li chiuda NON è banale,
// ed è per questo che non c'è. Un orfano significa "phoenixd ha incassato, ma
// invoice_id non combacia più", e per accreditarlo bisogna rispondere a domande
// che non sono tecniche:
//   - la riga esiste ancora, ma con un'altra invoice? Quel pagamento è un
//     doppio acquisto: va accreditato come rinnovo (e da quale data), o
//     rimborsato?
//   - la riga non esiste più (maintenance l'ha rimossa)? Chi la ricrea, con
//     quale tier e con quale decorrenza?
//   - l'importo è inferiore al prezzo: cosa si attiva, e per quanto?
// Sono scelte di policy su denaro. Finché non sono decise, la tabella È la rete:
// l'incasso resta registrato e verificabile, e una persona lo chiude. Un
// accreditamento automatico "ragionevole" scritto qui sbaglierebbe da solo, in
// silenzio, e su soldi.
