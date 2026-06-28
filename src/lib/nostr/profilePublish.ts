// Pubblicazione di aggiornamenti al profilo (kind:0) dell'utente.
//
// Usato dalla pagina NIP-05 per l'azione ESPLICITA "usa questo nome come mio
// NIP-05": registrare un nome (tabella names) fa solo risolvere il .well-known,
// NON tocca il profilo. Per far sì che i client mostrino `nome@flectos.com`
// come identificativo, l'utente deve dichiararlo nel campo `nip05` del proprio
// kind:0. Qui lo facciamo preservando il resto dei metadati.

import { SimplePool, type EventTemplate, type Event } from 'nostr-tools'
import { useRelayStore } from '../../store/relayStore'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, getFreshNip46Signer } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'

export interface ProfileMeta {
  name?: string
  display_name?: string
  picture?: string
  about?: string
  nip05?: string
  [k: string]: unknown
}

// Firma un EventTemplate instradando per metodo di login (stesso schema di
// buildAuthEvent in nip05Register, ma per eventi da pubblicare sui relay).
async function signEventAny(tmpl: EventTemplate, loginMethod: LoginMethod): Promise<Event> {
  if (loginMethod === 'nip46') return (await getFreshNip46Signer()).signEvent(tmpl)
  if (loginMethod === 'nip07') return getSigner('nip07').signEvent(tmpl)
  // chiave locale (generated / nsec / passkey-restored)
  return getCryptoWorker().signEvent(tmpl)
}

/** Legge il campo nip05 dichiarato nel kind:0 dell'utente (o null). */
export async function getProfileNip05(pubkey: string): Promise<string | null> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return null
  const pool = new SimplePool()
  try {
    const ev = await pool.get(relays, { kinds: [0], authors: [pubkey] })
    if (!ev?.content) return null
    const meta = JSON.parse(ev.content)
    return typeof meta?.nip05 === 'string' ? meta.nip05 : null
  } catch {
    return null
  } finally {
    pool.close(relays)
  }
}

/**
 * Imposta `nip05` nel profilo (kind:0) dell'utente PRESERVANDO il resto dei
 * metadati: fetcha l'ultimo kind:0, fa il merge del solo nip05, firma e pubblica.
 * Ritorna i metadati risultanti così il chiamante aggiorna il profileStore.
 * Azione esplicita dell'utente, mai automatica.
 */
export async function setProfileNip05(params: {
  pubkey: string
  nip05: string
  loginMethod: LoginMethod
}): Promise<ProfileMeta> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) throw new Error('Nessun relay configurato.')

  const pool = new SimplePool()
  try {
    // Ultimo kind:0 esistente: non sovrascrivere nome/picture/about/altro.
    const existing = await pool.get(relays, { kinds: [0], authors: [params.pubkey] })
    let meta: ProfileMeta = {}
    if (existing?.content) {
      try {
        const parsed = JSON.parse(existing.content)
        if (parsed && typeof parsed === 'object') meta = parsed as ProfileMeta
      } catch {
        /* contenuto non-JSON: ripartiamo da un profilo col solo nip05 */
      }
    }
    meta.nip05 = params.nip05

    const tmpl: EventTemplate = {
      kind: 0,
      content: JSON.stringify(meta),
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
    }
    const signed = await signEventAny(tmpl, params.loginMethod)

    // Pubblica su tutti i relay; basta che ALMENO uno accetti.
    const results = await Promise.allSettled(pool.publish(relays, signed))
    if (!results.some((r) => r.status === 'fulfilled')) {
      throw new Error("Nessun relay ha accettato l'aggiornamento del profilo.")
    }
    return meta
  } finally {
    pool.close(relays)
  }
}
