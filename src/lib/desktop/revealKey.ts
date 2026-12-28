import type { FlectosDesktopBridge } from './bridge'

export type DesktopRevealResult =
  | { status: 'revealed'; hex: string }
  | { status: 'needs-pin' }
  | { status: 'rate-limited'; seconds: number }
  | { status: 'wrong-pin' }
  | { status: 'unavailable' }

/**
 * Coordinates nsec reveal against the Desktop keychain bridge [SEC-19]:
 * - If a local PIN is enabled and no PIN was supplied, prompts before calling revealKey.
 * - If a PIN is supplied (or no PIN is enabled), calls revealKey and maps failures accurately.
 */
export async function requestDesktopRevealKey(
  bridge: Pick<FlectosDesktopBridge, 'keychain'>,
  pubkey: string,
  pin?: string,
): Promise<DesktopRevealResult> {
  try {
    if (!pin) {
      const status = await bridge.keychain.getStatus()
      if (status.pinEnabled) return { status: 'needs-pin' }
      const hex = await bridge.keychain.revealKey(pubkey)
      return hex ? { status: 'revealed', hex } : { status: 'unavailable' }
    }
    const hex = await bridge.keychain.revealKey(pubkey, pin)
    if (hex) return { status: 'revealed', hex }
    const status = await bridge.keychain.getStatus().catch(() => null)
    if (status && status.retryAfterSec > 0) {
      return { status: 'rate-limited', seconds: status.retryAfterSec }
    }
    return { status: 'wrong-pin' }
  } catch {
    return { status: 'unavailable' }
  }
}
