import { nip19 } from 'nostr-tools'

const PENDING_INVITE_KEY = 'flectos-pending-invite-pubkey'
const HEX64 = /^[0-9a-f]{64}$/i

export function buildInviteUrl(pubkeyHex: string, origin = 'https://flectos.com'): string {
  const norm = pubkeyHex.trim().toLowerCase()
  if (!HEX64.test(norm)) throw new Error('Invalid pubkey hex')
  const npub = nip19.npubEncode(norm)
  const base = origin.replace(/\/+$/, '')
  return `${base}/c/${npub}`
}

export function parseInviteNpub(raw: string | undefined | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim().replace(/^nostr:/i, '')
  if (!trimmed.toLowerCase().startsWith('npub1')) return null
  try {
    const decoded = nip19.decode(trimmed)
    if (decoded.type === 'npub' && typeof decoded.data === 'string' && HEX64.test(decoded.data)) {
      return decoded.data.toLowerCase()
    }
    return null
  } catch {
    return null
  }
}

export function setPendingInvitePubkey(pubkeyHex: string): void {
  const norm = pubkeyHex.trim().toLowerCase()
  if (!HEX64.test(norm)) return
  try {
    sessionStorage.setItem(PENDING_INVITE_KEY, norm)
  } catch {
    /* sessionStorage unavailable */
  }
}

export function consumePendingInvitePubkey(): string | null {
  try {
    const raw = sessionStorage.getItem(PENDING_INVITE_KEY)
    if (!raw) return null
    sessionStorage.removeItem(PENDING_INVITE_KEY)
    return HEX64.test(raw) ? raw.toLowerCase() : null
  } catch {
    return null
  }
}
