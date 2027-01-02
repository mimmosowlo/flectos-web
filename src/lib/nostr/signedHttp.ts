// Shared NIP-98 transport: sign exactly the bytes sent, with a fresh signer per request.
import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { createNip98AuthEvent, createNip98AuthEventNip07 } from './nip96'
import { getSigner, getFreshNip46Signer } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'
import { erroreHttpApi } from '../api/errori'
import { backendFetch, getCurrentBackendOrigin } from '../desktop/bridge'

// Instrada la firma NIP-98 per metodo di login (come nip05Register).
export async function buildAuthEvent(url: string, method: string, payloadHash: string, loginMethod: LoginMethod): Promise<object> {
  if (loginMethod === 'nip46') return createNip98AuthEventNip07(url, method, await getFreshNip46Signer(), payloadHash)
  if (loginMethod === 'nip07') return createNip98AuthEventNip07(url, method, getSigner('nip07'), payloadHash)
  return createNip98AuthEvent(url, method, payloadHash)
}

/**
 * POST firmato NIP-98. Esportato perché lo riusa anche accountClient: la firma
 * è legata all'''hash del body, quindi il body va serializzato UNA volta sola e
 * quella logica non va duplicata.
 */
export async function signedPost<T>(path: string, bodyObj: unknown, loginMethod: LoginMethod, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const origin = (await getCurrentBackendOrigin()).replace(/\/+$/, '')
  const url = `${origin}${path}`
  // Il body firmato DEVE essere identico a quello inviato: serializza una volta.
  const body = JSON.stringify(bodyObj)
  const payloadHash = bytesToHex(sha256(new TextEncoder().encode(body)))
  const authEvent = await buildAuthEvent(url, 'POST', payloadHash, loginMethod)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  const res = await backendFetch(url, {
    method: 'POST',
    ...(signal ? { signal } : {}),
    headers: { 'Content-Type': 'application/json', Authorization: `Nostr ${btoa(JSON.stringify(authEvent))}` },
    body,
  })
  if (!res.ok) throw await erroreHttpApi(res)
  return (await res.json()) as T
}

