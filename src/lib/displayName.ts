import { nip19 } from 'nostr-tools'

/**
 * Ordine UNICO di visualizzazione dei nomi in TUTTA la UI (allineato all'app
 * Android — DisplayNameResolver):
 *
 *   nickname/etichetta locale → display_name (NIP-01) → name (NIP-01)
 *   → nip05 (SOLO se verificato, anti-spoofing) → npub abbreviata.
 *
 * Mai la pubkey hex grezza. Usare SEMPRE questo helper per risolvere un nome da
 * mostrare, sia per funzioni esistenti che future.
 */
export function resolveDisplayName(
  nickname: string | null | undefined,
  profile: { display_name?: string; name?: string; nip05?: string; nip05Verified?: boolean } | null | undefined,
  pubkeyHex: string
): string {
  const nick = nickname?.trim()
  if (nick) return nick
  const dn = profile?.display_name?.trim()
  if (dn) return dn
  const n = profile?.name?.trim()
  if (n) return n
  const nip05 = profile?.nip05?.trim()
  // Solo nip05 VERIFICATO: un nip05 non verificato è un vettore di spoofing.
  if (nip05 && profile?.nip05Verified === true) return nip05
  return shortNpub(pubkeyHex)
}

/** npub abbreviata (fallback e uso diretto dove serve solo la chiave). */
export function shortNpub(pubkeyHex: string): string {
  try {
    const npub = nip19.npubEncode(pubkeyHex)
    return npub.slice(0, 12) + '…' + npub.slice(-4)
  } catch {
    return pubkeyHex.slice(0, 8) + '…' + pubkeyHex.slice(-4)
  }
}
