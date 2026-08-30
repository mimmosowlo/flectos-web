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
import { signEventAny } from './nip51Mute'
import type { LoginMethod } from '../../store/authStore'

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

// Esito tri-stato dell'escrow. Serve a #13: decidere se è SICURO generare una
// DB-key nuova. `fetchDbKeyEscrow` sopra collassa "vuoto" e "irraggiungibile" in
// null — indistinguibili, e generare su "irraggiungibile" sovrascrive una chiave
// che esiste ma non vediamo (perdita dati permanente).
export type DbKeyEscrowResult =
  | { status: 'found'; ct: string } // relay raggiunto, evento presente
  | { status: 'absent' }            // relay raggiunti + EOSE, nessun evento: assenza POSITIVA
  | { status: 'unreachable' }       // niente relay, o nessuna EOSE entro il timeout: ignoto

// Distingue assenza-provata da irraggiungibilità. Generare una chiave nuova è
// lecito SOLO su 'absent'. La `oneose` di subscribeMany è aggregata (fira quando
// TUTTI i relay hanno EOSE'd, abstract-pool.js); gli eventi stored precedono
// l'EOSE per-relay, quindi 'found' si risolve prima dell'EOSE aggregato. Un relay
// che non connette non conta nell'EOSE → nessun oneose → timeout → 'unreachable'.
export async function fetchDbKeyEscrowStatus(pubkey: string, timeoutMs = 4000): Promise<DbKeyEscrowResult> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return { status: 'unreachable' }
  const pool = new SimplePool()
  return await new Promise<DbKeyEscrowResult>((resolve) => {
    let settled = false
    const finish = (r: DbKeyEscrowResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { sub.close() } catch { /* già chiusa */ }
      pool.close(relays)
      resolve(r)
    }
    const timer = setTimeout(() => finish({ status: 'unreachable' }), timeoutMs)
    const sub = pool.subscribeMany(
      relays,
      { kinds: [KIND], authors: [pubkey], '#d': [D_TAG], limit: 1 },
      {
        onevent: (ev) => { if (ev.content) finish({ status: 'found', ct: ev.content }) },
        oneose: () => finish({ status: 'absent' }),
      }
    )
  })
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

/** Come publishDbKeyEscrow, ma instradata per metodo di login (worker locale oltre
 *  a NIP-07/46). Serve alla convergenza del Drive: anche i login locali (nsec/passkey)
 *  devono poter pubblicare l'escrow (seed della DB-key canonica). Best-effort. */
export async function publishDbKeyEscrowAny(loginMethod: LoginMethod, ciphertext: string): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return
  const signed = await signEventAny(
    { kind: KIND, content: ciphertext, created_at: Math.floor(Date.now() / 1000), tags: [['d', D_TAG]] },
    loginMethod,
  )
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
