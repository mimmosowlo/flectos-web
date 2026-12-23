// Chiave dell'account di SERVIZIO Flectos (mittente dei reminder NIP-17).
// La nsec NON sta nel codice: viene letta da env (Secret Cloudflare Pages
// FLECTOS_SERVICE_NSEC, hex 64 char oppure formato nsec1...). La pubkey è
// pubblica (è il mittente: documentarla così gli utenti riconoscono i reminder
// legittimi). Vedi spec §reminder.

import { getPublicKey, nip19 } from 'nostr-tools'
import { hexToBytes } from '@noble/hashes/utils.js'

export interface ServiceKey {
  sk: Uint8Array
  pk: string // hex lowercase
}

/** Parsa la nsec del servizio (nsec1... o hex). Ritorna null se assente/non valida. */
export function parseServiceKey(secret: string | undefined): ServiceKey | null {
  if (!secret) return null
  const s = secret.trim()
  try {
    if (s.startsWith('nsec1')) {
      const dec = nip19.decode(s)
      if (dec.type !== 'nsec') return null
      const sk = dec.data
      return { sk, pk: getPublicKey(sk) }
    }
    if (/^[0-9a-fA-F]{64}$/.test(s)) {
      const sk = hexToBytes(s.toLowerCase())
      return { sk, pk: getPublicKey(sk) }
    }
  } catch {
    return null
  }
  return null
}
