// FL-06 (audit 2026-09-21): la cifratura at-rest era FAIL-OPEN.
//
// Con signer remoto (NIP-07/46) la DB key può non arrivare: il setup ha un timeout
// di 8 secondi e, quando scade, `clearDbKey()` azzera la chiave. Da lì in poi ogni
// scrittura finiva in IndexedDB IN CHIARO mentre l'impostazione diceva "cifratura
// attiva". E non era solo il caso del timeout: finché il signer non risponde la
// chiave non c'è, quindi il chiaro era lo STATO DI PARTENZA, non un'eccezione.
//
// Qui si toglie la decisione implicita. Tre modi, e uno solo scrive:
//
//   encrypt   la chiave c'è: si cifra (percorso normale);
//   defer     la chiave non c'è e l'utente NON ha acconsentito al chiaro: la
//             scrittura va in CODA e parte da sola quando la chiave arriva. La
//             sessione resta usabile — i messaggi sono in memoria e partono
//             comunque verso i relay — si rinvia solo la persistenza locale;
//   plaintext l'utente ha scelto ESPLICITAMENTE di salvare in chiaro su questo
//             dispositivo: è l'opt-in che prima era il comportamento automatico.
//
// Costo dichiarato, perché è un compromesso e non un regalo: se l'app viene chiusa
// prima che la chiave arrivi, le scritture rimaste in coda non sono mai state
// salvate su QUESTO dispositivo. Il caso normale è un signer che risponde entro
// pochi secondi, e il messaggio è già stato consegnato ai relay. Una scelta
// implicita che perde dati in silenzio resta peggiore di una esplicita che li
// perde solo se chiudi subito.
import { useAtRestStore } from '../../store/atRestStore'
import type { LoginMethod } from '../../store/authStore'

export type AtRestWriteMode = 'encrypt' | 'defer' | 'plaintext'

/**
 * La cifratura at-rest è stata CHIESTA su questo dispositivo?
 *
 * Non è la stessa domanda di "la chiave è pronta", ed è la differenza che evita
 * una regressione: per un login remoto con l'opzione SPENTA il chiaro è il
 * comportamento VOLUTO, non un degrado. Rinviare le scritture in quel caso
 * significherebbe non salvare mai nulla.
 *
 * - login locali (generated/nsec): la chiave si deriva dalla privkey, quindi la
 *   cifratura è richiesta per costruzione (l'opzione in Impostazioni riguarda i
 *   signer remoti, dove la chiave non è derivabile);
 * - login remoti: dipende dall'opzione;
 * - non loggato: no.
 */
export function atRestRequestedFor(
  loginMethod: LoginMethod | null,
  encryptAtRestRemote: boolean,
): boolean {
  if (!loginMethod) return false
  if (loginMethod === 'nip07' || loginMethod === 'nip46') return encryptAtRestRemote
  return true
}

/**
 * Decisione PURA: cosa fare di una scrittura at-rest adesso.
 * Estratta perché è la regola di sicurezza del fix, e va testata senza IndexedDB.
 */
export function atRestWriteMode(args: {
  hasKey: boolean
  /** L'utente ha chiesto la cifratura at-rest su questo dispositivo. */
  atRestRequested: boolean
  plaintextOptIn: boolean
}): AtRestWriteMode {
  if (args.hasKey) return 'encrypt'
  // Non richiesta: il chiaro è voluto (login remoto con l'opzione spenta, o
  // nessuna identità attiva). Rinviare qui sarebbe un guasto, non una protezione.
  if (!args.atRestRequested) return 'plaintext'
  return args.plaintextOptIn ? 'plaintext' : 'defer'
}

// ── Coda delle scritture rinviate ───────────────────────────────────────────
//
// In memoria, di proposito: la coda non sopravvive al riavvio, perché al riavvio
// si ritenta lo sblocco e la verità va ricalcolata da capo (stessa scelta dello
// store di postura, che infatti non è persistito).

type DeferredWrite = (isCurrent: () => boolean) => Promise<void>
interface QueuedWrite {
  op: DeferredWrite
  owner: string
  tags: readonly string[]
  cancelled: boolean
}
const coda: QueuedWrite[] = []
const active = new Set<QueuedWrite>()
let owner = ''
let generation = 0
let running: Promise<number> | null = null

// Opt-out first blocks new encrypted writes, then waits for already-running ones.
// This prevents an async encryption from landing AFTER the plaintext rewrite.
const pausedOwners = new Set<string>()
const pendingWrites = new Map<string, Set<Promise<unknown>>>()
export function atRestWritesPaused(forOwner: string): boolean { return pausedOwners.has(forOwner) }
export async function trackAtRestWrite<T>(forOwner: string, op: () => Promise<T>): Promise<T> {
  const writes = pendingWrites.get(forOwner) ?? new Set<Promise<unknown>>()
  pendingWrites.set(forOwner, writes)
  const work = op()
  writes.add(work)
  try { return await work } finally { writes.delete(work); if (!writes.size) pendingWrites.delete(forOwner) }
}
export async function pauseAtRestWrites(forOwner: string): Promise<() => void> {
  if (pausedOwners.has(forOwner)) throw new Error('AT_REST_TRANSITION_PENDING')
  pausedOwners.add(forOwner)
  await Promise.allSettled([...(pendingWrites.get(forOwner) ?? [])])
  return () => { pausedOwners.delete(forOwner) }
}

function updateCount(): void {
  useAtRestStore.getState().setInCoda(deferredWriteCount())
}

/** A switch suspends A's queue; only A's next successful unlock may flush it. */
export function setDeferredWriteOwner(pubkey: string): void {
  if (owner !== pubkey) { owner = pubkey; generation++ }
  updateCount()
}

export function deferredWriteCount(): number {
  return coda.filter((entry) => !entry.cancelled && entry.owner === owner).length
}

export function deferWrite(
  op: DeferredWrite,
  options: { owner?: string; tags?: readonly string[] } = {},
): void {
  coda.push({ op, owner: options.owner ?? owner, tags: options.tags ?? [], cancelled: false })
  updateCount()
}

/** Also invalidates an in-flight encryption before it can write back. */
export function cancelDeferredWrites(tag: string, forOwner = owner): void {
  for (const entry of [...coda, ...active]) {
    if (entry.owner === forOwner && entry.tags.includes(tag)) entry.cancelled = true
  }
  for (let i = coda.length - 1; i >= 0; i--) if (coda[i].cancelled) coda.splice(i, 1)
  updateCount()
}

export async function flushDeferredWrites(): Promise<number> {
  if (running) {
    await running
    return deferredWriteCount() ? flushDeferredWrites() : 0
  }
  const expectedOwner = owner
  const expectedGeneration = generation
  const batch = coda.filter((entry) => !entry.cancelled && entry.owner === expectedOwner)
  if (!batch.length) return 0
  running = (async () => {
    let done = 0
    for (const entry of batch) {
      if (generation !== expectedGeneration || owner !== expectedOwner) break
      const index = coda.indexOf(entry)
      if (index < 0 || entry.cancelled) continue
      coda.splice(index, 1)
      active.add(entry)
      const isCurrent = () => !entry.cancelled && owner === entry.owner && generation === expectedGeneration
      try {
        await entry.op(isCurrent)
        if (isCurrent()) done++
        else if (!entry.cancelled) coda.push(entry)
      } catch (error) {
        // Keep failed writes available for a later retry instead of losing data.
        if (!entry.cancelled) coda.push(entry)
        console.warn('[atRest] scrittura rinviata non completata:', error)
      } finally {
        active.delete(entry)
        updateCount()
      }
    }
    return done
  })()
  try { return await running } finally { running = null; updateCount() }
}

export function dropDeferredWrites(forOwner?: string): void {
  for (const entry of [...coda, ...active]) if (forOwner === undefined || entry.owner === forOwner) entry.cancelled = true
  for (let i = coda.length - 1; i >= 0; i--) if (coda[i].cancelled) coda.splice(i, 1)
  if (forOwner === undefined || forOwner === owner) generation++
  updateCount()
}

export function drainDeferredWritesForTest(): void {
  for (const entry of active) entry.cancelled = true
  coda.length = 0
  owner = ''
  pausedOwners.clear()
  generation++
  updateCount()
}

// Quando la cifratura at-rest non è più richiesta (transizione true → false),
// le scritture rinviate possono finalmente essere eseguite in chiaro.
// Sottoscrivere lo store da qui evita sia il ciclo di import sia un import()
// dinamico inefficace in bundle.
useAtRestStore.subscribe((state, prev) => {
  if (prev.richiesta && !state.richiesta) {
    void flushDeferredWrites()
  }
})
