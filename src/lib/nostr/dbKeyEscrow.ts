// Escrow della DB-key at-rest sui relay (Stadio 1 robustezza chiavi). Per i login
// remoti (NIP-07/46) la DB-key è casuale e vive cifrata-verso-sé in localStorage:
// se il browser viene ripulito o si cambia dispositivo, va persa. Qui la
// custodiamo ANCHE su un evento NIP-78 (kind:30078) col MEDESIMO ciphertext
// NIP-44 (opaco per chiunque, decifrabile solo dal signer). Così è ripristinabile
// da qualsiasi dispositivo con lo stesso signer. Additivo: non cambia la chiave.
//
// Privacy: l'evento è pubblico ma il contenuto è ciphertext; il d-tag rivela solo
// che questo pubkey usa la cifratura at-rest di Flectos (metadato minore, come i
// puntatori già pubblici). Nessuna riduzione di sicurezza (NIP-44 verso sé stessi).

import { SimplePool } from 'nostr-tools'
import { useRelayStore } from '../../store/relayStore'
import type { NostrSigner } from './remoteSigner'

const KIND = 30078
const D_TAG = 'flectos/dbkey'

/** Ciphertext della DB-key escrowed sui relay, o null se assente/non raggiungibile. */
export async function fetchDbKeyEscrow(pubkey: string): Promise<string | null> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return null
  const pool = new SimplePool()
  try {
    const ev = await pool.get(relays, { kinds: [KIND], authors: [pubkey], '#d': [D_TAG] })
    return ev?.content || null
  } catch {
    return null
  } finally {
    pool.close(relays)
  }
}

/** Pubblica l'escrow (ciphertext già pronto) come evento NIP-78. Best-effort. */
export async function publishDbKeyEscrow(signer: NostrSigner, ciphertext: string): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return
  const signed = await signer.signEvent({
    kind: KIND,
    content: ciphertext,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['d', D_TAG]],
  })
  const pool = new SimplePool()
  try {
    await Promise.allSettled(pool.publish(relays, signed))
  } finally {
    pool.close(relays)
  }
}

/** Pubblica l'escrow solo se non è già presente sui relay (migrazione idempotente). */
export async function ensureDbKeyEscrow(pubkey: string, signer: NostrSigner, ciphertext: string): Promise<void> {
  try {
    if (await fetchDbKeyEscrow(pubkey)) return
    await publishDbKeyEscrow(signer, ciphertext)
  } catch {
    /* best-effort: se i relay non rispondono, resta il solo localStorage */
  }
}
