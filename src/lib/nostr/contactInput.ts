// Interpreta cio' che l'utente incolla o scansiona per avviare una chat.
//
// Un solo parser per il campo di testo e per i QR: il QR del pannello identita'
// contiene `nostr:npub1...` (NIP-21), e finche' il campo accettava solo
// `npub1...` nudo, chi incollava il contenuto di un QR Flectos riceveva un
// errore. Qui confluiscono tutte le forme accettate.
//
// Sicurezza: il testo di un QR e' input ostile. Non si apre MAI un URL
// arbitrario: l'unico link riconosciuto e' l'invito a un gruppo di Flectos, e
// se ne ricostruisce il percorso dai soli parametri noti, cosi' nulla di
// estraneo passa al router.

import { nip19 } from 'nostr-tools'
import { parseNip05 } from './nip05'
import { getBackendOrigin } from '../desktop/bridge'

export type ContactInput =
  | { kind: 'pubkey'; pubkey: string }
  | { kind: 'nip05'; address: string }
  /** Solo la query ripulita: il percorso `/group/join` resta letterale nel
   *  chiamante (guardia navigazioniLetterali, open redirect di React Router). */
  | { kind: 'groupInvite'; query: string }

/** Oltre questa lunghezza non e' un contatto: niente decodifiche su testo enorme. */
const MAX_LEN = 2048
const HEX64 = /^[0-9a-f]{64}$/i

/** Origini da cui si accettano link d'invito: il sito ufficiale e quello corrente. */
function trustedOrigins(): string[] {
  const own = getBackendOrigin()
  // Solo origini http(s): in un contesto opaco `origin` vale la stringa "null",
  // la stessa di un URL `data:`, che altrimenti passerebbe il confronto.
  return ['https://flectos.com', own].filter((o) => /^https?:\/\/[^/]+$/.test(o))
}

function decodeBech32(value: string): string | null {
  try {
    const d = nip19.decode(value)
    if (d.type === 'npub') return d.data
    if (d.type === 'nprofile') return d.data.pubkey
  } catch {
    // bech32 non valido: si prova con le altre forme
  }
  return null
}

function groupInviteQuery(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (!trustedOrigins().includes(url.origin)) return null
  // HashRouter: la rotta sta dopo '#', es. https://flectos.com/#/group/join?id=...
  const hash = url.hash.replace(/^#/, '')
  const [route, query = ''] = hash.split('?', 2)
  if (route !== '/group/join') return null
  const src = new URLSearchParams(query)
  const id = src.get('id')
  if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null
  const out = new URLSearchParams({ id })
  const name = src.get('name')
  if (name) out.set('name', name.slice(0, 200))
  const admin = src.get('admin')
  if (admin && HEX64.test(admin)) out.set('admin', admin.toLowerCase())
  // `key` serve solo a far dire "invito in formato vecchio" a GroupJoinPage, che
  // poi rifiuta il link: la chiave in un URL non viene mai usata. Senza, un
  // invito vecchio scansionato finiva su un errore sbagliato ("manca l'admin").
  // Parità con ContactInput.kt di Android.
  const key = src.get('key')
  if (key && HEX64.test(key)) out.set('key', key.toLowerCase())
  return out.toString()
}

/** `null` se il testo non e' un contatto riconoscibile. */
export function parseContactInput(raw: string): ContactInput | null {
  const text = raw.trim()
  if (!text || text.length > MAX_LEN) return null

  const invite = groupInviteQuery(text)
  if (invite) return { kind: 'groupInvite', query: invite }

  // Link personale di invito Flectos: https://flectos.com/c/<npub> (o /#/c/<npub>)
  try {
    const u = new URL(text)
    if (trustedOrigins().includes(u.origin)) {
      const candidate = u.pathname.startsWith('/c/')
        ? u.pathname.slice(3).replace(/\/+$/, '')
        : u.hash.startsWith('#/c/')
          ? u.hash.slice(4).replace(/\/+$/, '')
          : null
      if (candidate && candidate.toLowerCase().startsWith('npub1')) {
        const pubkey = decodeBech32(candidate.toLowerCase())
        if (pubkey && HEX64.test(pubkey)) return { kind: 'pubkey', pubkey: pubkey.toLowerCase() }
      }
    }
  } catch {
    /* non e' un URL */
  }

  // NIP-21: `nostr:` davanti a un identificatore bech32.
  const value = text.replace(/^nostr:/i, '')
  const lower = value.toLowerCase()

  if (lower.startsWith('npub1') || lower.startsWith('nprofile1')) {
    const pubkey = decodeBech32(lower)
    return pubkey && HEX64.test(pubkey) ? { kind: 'pubkey', pubkey: pubkey.toLowerCase() } : null
  }
  if (HEX64.test(value)) return { kind: 'pubkey', pubkey: lower }
  // NIP-05 con le stesse regole della verifica (`parseNip05`), senza `nostr:`.
  const nip05 = value === text ? parseNip05(value) : null
  if (nip05) return { kind: 'nip05', address: `${nip05.name}@${nip05.domain}` }
  return null
}
