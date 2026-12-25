// Shared helpers for encrypted one-time passkey handoff from browser -> Flectos Desktop.
// Zero React/store imports so both the crypto worker and UI can reuse them safely.

export const HANDOFF_PREFIX = 'flectos-handoff-v1:'
export const HANDOFF_HKDF_INFO = 'flectos-desktop-passkey-handoff-v1'

const HEX32 = /^[0-9a-f]{32}$/i

export interface HandoffTokenPayload {
  s: string // 32-hex sessionId
  p: string // 64-hex pubkey
  m: 'generated' | 'nsec'
  e: string // base64url raw P-256 ephemeral public key (65 bytes)
  i: string // base64url 12-byte AES-GCM IV
  c: string // base64url AES-GCM ciphertext + tag
}

export function b64UrlEncode(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function b64UrlDecode(s: string): Uint8Array {
  const normalized = s.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const bin = atob(padded)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function isValidSessionId(s: string): boolean {
  return HEX32.test(s)
}

export function decodeDesktopPubRaw(k: string): Uint8Array | null {
  try {
    const raw = b64UrlDecode(k)
    if (raw.length !== 65 || raw[0] !== 0x04) return null
    return raw
  } catch {
    return null
  }
}

export async function computeSasCode(desktopPubRaw: Uint8Array, sessionId: string): Promise<string> {
  const sidBytes = new TextEncoder().encode(sessionId.toLowerCase())
  const buf = new Uint8Array(desktopPubRaw.length + sidBytes.length)
  buf.set(desktopPubRaw, 0)
  buf.set(sidBytes, desktopPubRaw.length)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
  const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength)
  const num = view.getUint32(0, false) % 1_000_000
  const padded = String(num).padStart(6, '0')
  return `${padded.slice(0, 3)} ${padded.slice(3)}`
}

export function encodeHandoffToken(payload: HandoffTokenPayload): string {
  const json = JSON.stringify({ v: 1, ...payload })
  return HANDOFF_PREFIX + b64UrlEncode(new TextEncoder().encode(json))
}
