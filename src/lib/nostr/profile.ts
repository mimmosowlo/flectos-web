import { useProfileStore } from '../../store/profileStore'
import { verifyNip05 } from './nip05'
import type { NostrClient } from './client'

// Dedup in-flight: ConversationList re-esegue l'effect ad ogni messaggio
// in arrivo (cambio di `conversations`), generando N fetch concorrenti per
// lo stesso pubkey. Nei log si vedevano 8-10 [profile] fetch start per
// pubkey. Una sola promise per pubkey è sufficiente: tutte le chiamate
// concorrenti aspettano lo stesso risultato.
const inFlight = new Map<string, Promise<void>>()

/**
 * Fetcha kind:0 per `pubkey` da tutti i relay e popola il `profileStore`.
 * Avvia in background la verifica NIP-05 se il profilo dichiara un nip05.
 *
 * Usato da `useProfile` (apertura chat / header) e da `ConversationList`
 * (refresh dei contatti in elenco). Tenere la logica in un punto solo evita
 * che le due strade divergano (es. solo una applica la verifica nip05, solo
 * una valida l'HTTPS sulla picture).
 */
export async function fetchAndStoreProfile(
  client: NostrClient,
  pubkey: string,
  signal?: { cancelled: boolean }
): Promise<void> {
  const pending = inFlight.get(pubkey)
  if (pending) return pending
  const task = doFetch(client, pubkey, signal).finally(() => {
    inFlight.delete(pubkey)
  })
  inFlight.set(pubkey, task)
  return task
}

async function doFetch(
  client: NostrClient,
  pubkey: string,
  signal?: { cancelled: boolean }
): Promise<void> {
  console.debug('[profile] fetch start', pubkey.slice(0, 8))
  const event = await client.fetchProfile(pubkey)
  console.debug('[profile] fetch result', pubkey.slice(0, 8), event ? `ok name="${JSON.parse(event.content).name}"` : 'null (no kind:0)')
  if (signal?.cancelled) return

  const now = Math.floor(Date.now() / 1000)
  const store = useProfileStore.getState()

  if (!event) {
    // Nessun kind:0 trovato: segniamo fetchedAt per rispettare il TTL
    // e non riprovare in loop. Riproveremo allo scadere del TTL.
    store.setProfile({ pubkey, fetchedAt: now })
    return
  }

  try {
    const meta = JSON.parse(event.content)
    // Fix SEC-4: accetta solo URL HTTPS per le immagini profilo — previene
    // tracking pixel e l'uso di schemi arbitrari (javascript:, data:, ecc.)
    const pictureUrl = typeof meta.picture === 'string' && /^https:\/\/.+/.test(meta.picture)
      ? meta.picture
      : undefined
    const nip05 = typeof meta.nip05 === 'string' ? meta.nip05 : undefined

    store.setProfile({
      pubkey,
      name: typeof meta.name === 'string' ? meta.name : undefined,
      display_name: typeof meta.display_name === 'string' ? meta.display_name : undefined,
      picture: pictureUrl,
      about: typeof meta.about === 'string' ? meta.about : undefined,
      nip05,
      nip05Verified: undefined,
      fetchedAt: now
    })

    if (nip05) {
      // Verifica in background: la spunta apparirà quando il fetch a
      // .well-known/nostr.json risponde. Mai bloccare il render del profilo.
      verifyNip05(nip05, pubkey).then((ok) => {
        if (signal?.cancelled) return
        const current = useProfileStore.getState().getProfile(pubkey)
        if (!current) return
        useProfileStore.getState().setProfile({ ...current, nip05Verified: ok })
      })
    }
  } catch {
    store.setProfile({ pubkey, fetchedAt: now })
  }
}
