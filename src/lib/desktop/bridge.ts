// Minimal runtime bridge between flectos-web and the Electron desktop shell.
// Zero React/store imports: safe to load eagerly without inflating the landing bundle.

export type DesktopPlatform = 'linux' | 'win32' | 'darwin'
export type DesktopThemeMode = 'light' | 'dark' | 'system'

export interface DesktopKeychainStatus {
  available: boolean
  backend: string
  pinEnabled: boolean
  locked: boolean
  autoLockMinutes: number
  retryAfterSec: number
}

export interface DesktopSettings {
  autoLaunch: boolean
  minimizeToTray: boolean
  checkUpdates: boolean
  backendOrigin: string
}

export interface DesktopUpdateCheck {
  available: boolean
  currentVersion: string
  latestVersion?: string
  releaseUrl?: string
  error?: string
}

export interface FlectosDesktopBridge {
  isDesktop: true
  platform: DesktopPlatform
  version: string
  backendOrigin: string
  getBackendOrigin?(): Promise<string>
  hasCustomTitlebar?: boolean
  backendFetch(req: {
    path: string
    method?: string
    headers?: Record<string, string>
    body?: string
    expectedOrigin?: string
  }): Promise<{
    status: number
    statusText: string
    headers: Record<string, string>
    body: string
  }>
  keychain: {
    getStatus(): Promise<DesktopKeychainStatus>
    saveKey(pubkey: string, privkeyHex: string): Promise<{ saved: boolean; reason?: string }>
    unlockKey(pubkey: string): Promise<string | null>
    revealKey(pubkey: string, pin?: string): Promise<string | null>
    deleteKey(pubkey: string): Promise<void>
    listStoredPubkeys(): Promise<string[]>
    unlockWithPin(pin: string): Promise<{ ok: boolean; retryAfterSec?: number }>
    lockNow(): Promise<void>
    setPin(newPin: string, currentPin?: string): Promise<{ ok: boolean; error?: string; retryAfterSec?: number }>
    removePin(currentPin: string): Promise<{ ok: boolean; error?: string; retryAfterSec?: number }>
    setAutoLockMinutes(minutes: number): Promise<void>
    resetVault(): Promise<void>
    onLockStateChanged(cb: (state: { locked: boolean; pinEnabled: boolean }) => void): () => void
  }
  notifications: {
    show(payload: {
      title: string
      body: string
      tag?: string
      conversationId?: string
      silent?: boolean
      requireInteraction?: boolean
      isCall?: boolean
    }): Promise<void>
    close(tag: string): Promise<void>
    onOpenConversation(cb: (conversationId: string) => void): () => void
  }
  setBadgeCount(count: number): Promise<void>
  setLocale(locale: 'en' | 'it'): Promise<void>
  setTheme?(theme: DesktopThemeMode): Promise<void>
  settings: {
    get(): Promise<DesktopSettings>
    setAutoLaunch(enabled: boolean): Promise<{ ok: boolean; enabled: boolean }>
    setMinimizeToTray(enabled: boolean): Promise<void>
    setCheckUpdates(enabled: boolean): Promise<void>
    setBackendOrigin(origin: string): Promise<{ ok: boolean; backendOrigin: string; error?: string }>
  }
  updater: {
    checkNow(): Promise<DesktopUpdateCheck>
    openDownload(url: string): Promise<void>
    onUpdateAvailable(
      cb: (info: { currentVersion: string; latestVersion: string; releaseUrl: string }) => void,
    ): () => void
  }
  clipboard?: {
    copySecret(text: string, ttlMs?: number): Promise<boolean>
  }
  passkey: {
    start(): Promise<{ sessionId: string; sasCode: string; url: string; expiresAt: number }>
    complete(token: string): Promise<{
      ok: boolean
      pubkey?: string
      privkeyHex?: string
      loginMethod?: 'generated' | 'nsec'
      error?: string
    }>
    cancel(): Promise<void>
  }
}

declare global {
  interface Window {
    flectosDesktop?: FlectosDesktopBridge
  }
}

export function getDesktopBridge(): FlectosDesktopBridge | null {
  if (typeof window === 'undefined') return null
  const b = window.flectosDesktop
  return b && b.isDesktop === true ? b : null
}

export function isDesktop(): boolean {
  return getDesktopBridge() !== null
}

export function getBackendOrigin(): string {
  const b = getDesktopBridge()
  if (b?.backendOrigin) return b.backendOrigin
  return typeof window !== 'undefined' ? window.location.origin : 'https://flectos.com'
}

export async function getCurrentBackendOrigin(): Promise<string> {
  const b = getDesktopBridge()
  if (b?.getBackendOrigin) {
    const origin = await b.getBackendOrigin()
    if (origin) return origin
  }
  return getBackendOrigin()
}

const PROXY_HEADERS = ['accept', 'content-type', 'authorization'] as const

function pickHeaders(raw?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw) return out
  const h = new Headers(raw)
  for (const k of PROXY_HEADERS) {
    const v = h.get(k)
    if (v) out[k] = v
  }
  return out
}

export async function backendFetch(input: string, init?: RequestInit): Promise<Response> {
  const bridge = getDesktopBridge()
  if (!bridge) return fetch(input, init)

  const origin = (await getCurrentBackendOrigin()).replace(/\/+$/, '')
  let parsed: URL
  try {
    parsed = new URL(input)
  } catch {
    return fetch(input, init)
  }

  const isProxiedPath =
    parsed.origin === origin &&
    (parsed.pathname.startsWith('/api/') || parsed.pathname.startsWith('/.well-known/'))

  if (!isProxiedPath) return fetch(input, init)

  const signal = init?.signal
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  const body = typeof init?.body === 'string' ? init.body : undefined
  const res = await bridge.backendFetch({
    path: parsed.pathname + parsed.search,
    method: init?.method ?? 'GET',
    headers: pickHeaders(init?.headers),
    expectedOrigin: origin,
    ...(body !== undefined ? { body } : {}),
  })

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  })
}
