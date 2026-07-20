// Client Web Push (Fase 3): sottoscrive il browser al push e registra la
// subscription sul gateway (firmata NIP-98). unsubscribe fa l'inverso.
// Il push è vuoto: il service worker (src/sw.ts) mostra una notifica generica.

import { createNip98AuthEvent, createNip98AuthEventNip07 } from '../nostr/nip96'
import { getSigner, getFreshNip46Signer } from '../nostr/remoteSigner'
import { bytesToHex } from '@noble/hashes/utils'
import { sha256 } from '@noble/hashes/sha256'
import type { LoginMethod } from '../../store/authStore'

export function isPushSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

// base64url -> Uint8Array (per applicationServerKey).
function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function fetchVapidPublic(): Promise<string | null> {
  const res = await fetch(`${location.origin}/api/push/vapid-public`, { headers: { Accept: 'application/json' } })
  if (!res.ok) return null
  const data = (await res.json()) as { publicKey?: string | null }
  return data.publicKey ?? null
}

async function buildAuthEvent(url: string, method: string, payloadHash: string, loginMethod: LoginMethod): Promise<object> {
  if (loginMethod === 'nip46') return createNip98AuthEventNip07(url, method, await getFreshNip46Signer(), payloadHash)
  if (loginMethod === 'nip07') return createNip98AuthEventNip07(url, method, getSigner('nip07'), payloadHash)
  return createNip98AuthEvent(url, method, payloadHash)
}

async function signedFetch(path: string, method: string, bodyObj: unknown, loginMethod: LoginMethod): Promise<Response> {
  const url = `${location.origin}${path}`
  const body = JSON.stringify(bodyObj)
  const payloadHash = bytesToHex(sha256(new TextEncoder().encode(body)))
  const authEvent = await buildAuthEvent(url, method, payloadHash, loginMethod)
  return fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Nostr ${btoa(JSON.stringify(authEvent))}` },
    body,
  })
}

/** True se questo browser è già sottoscritto al push. */
export async function isSubscribed(): Promise<boolean> {
  if (!isPushSupported()) return false
  const reg = await navigator.serviceWorker.ready
  return (await reg.pushManager.getSubscription()) !== null
}

/**
 * Attiva il push: chiede il permesso, sottoscrive il browser (VAPID) e registra
 * la subscription sul gateway. Ritorna false se non supportato / permesso negato /
 * push non configurato lato server.
 */
export async function subscribeToPush(loginMethod: LoginMethod): Promise<boolean> {
  if (!isPushSupported()) return false
  if (Notification.permission !== 'granted') {
    if ((await Notification.requestPermission()) !== 'granted') return false
  }
  const vapidPublic = await fetchVapidPublic()
  if (!vapidPublic) return false // push non configurato lato server

  const reg = await navigator.serviceWorker.ready
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(vapidPublic) as BufferSource }))

  const res = await signedFetch('/api/push/register', 'POST', { subscription: sub.toJSON() }, loginMethod)
  return res.ok
}

/** Disattiva il push: rimuove la subscription dal browser e dal gateway. */
export async function unsubscribeFromPush(loginMethod: LoginMethod): Promise<void> {
  if (!isPushSupported()) return
  const reg = await navigator.serviceWorker.ready
  const sub = await reg.pushManager.getSubscription()
  if (!sub) return
  const endpoint = sub.endpoint
  await sub.unsubscribe().catch(() => {})
  await signedFetch('/api/push/register', 'DELETE', { endpoint }, loginMethod).catch(() => {})
}
