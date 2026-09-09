// Recupero del Drive quando la DB-key attuale non decifra il manifest (tipico
// dopo un cambio di metodo di login). Prova a recuperare la vecchia DB-key dai
// blob at-rest ancora presenti in localStorage (login remoto precedente): la
// sessione LOCALE corrente ha la privkey, quindi può auto-decifrare (NIP-44)
// quei blob. Se ci riesce, il manifest si decifra e va poi ri-salvato con la
// DB-key corrente (migrazione). Se i blob non ci sono più, non c'è nulla da
// recuperare (chiave persa = dati non decifrabili, per design zero-knowledge).

import { hexToBytes } from '@noble/hashes/utils.js'
import { getCryptoWorker } from '../crypto/workerClient'
import { fetchDbKeyEscrow } from '../nostr/dbKeyEscrow'
import { fetchDrivePointer } from './pointer'
import { decryptManifest, validateManifest, type DriveManifest } from './manifest'
import type { LoginMethod } from '../../store/authStore'

const BLOB_PREFIX = 'flectos-dbkey-'

/** True se esiste almeno un blob DB-key at-rest in localStorage. */
export function hasRecoverableBlob(): boolean {
  return Object.keys(localStorage).some((k) => k.startsWith(BLOB_PREFIX))
}

async function keyFromCiphertext(ct: string, pubkey: string): Promise<CryptoKey | null> {
  try {
    const keyHex = await getCryptoWorker().nip44Decrypt(ct, pubkey)
    if (!/^[0-9a-f]{64}$/i.test(keyHex)) return null
    return crypto.subtle.importKey('raw', hexToBytes(keyHex) as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  } catch {
    return null // ciphertext non decifrabile dalla sessione corrente
  }
}

/**
 * DB-key candidate per il recupero, auto-decifrate con la privkey della sessione
 * LOCALE corrente: (1) HKDF della sessione locale — un Drive scritto prima della
 * convergenza da un login locale è cifrato così; (2) blob at-rest in localStorage;
 * (3) l'escrow sui relay (Stadio 1) — così una sessione locale (passkey) recupera
 * un Drive cifrato in una sessione remota (estensione).
 */
async function candidateDbKeys(pubkey: string, loginMethod: LoginMethod): Promise<CryptoKey[]> {
  const out: CryptoKey[] = []
  // 1) HKDF (solo login locali: la privkey è nel worker).
  if (loginMethod === 'generated' || loginMethod === 'nsec') {
    try {
      const hex = await getCryptoWorker().getDbKeyHex()
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        out.push(await crypto.subtle.importKey('raw', hexToBytes(hex) as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']))
      }
    } catch { /* privkey non nel worker: skip */ }
  }
  // 2) blob at-rest.
  for (const bk of Object.keys(localStorage).filter((k) => k.startsWith(BLOB_PREFIX))) {
    const blob = localStorage.getItem(bk)
    if (blob) { const k = await keyFromCiphertext(blob, pubkey); if (k) out.push(k) }
  }
  // 3) escrow.
  const escrowCt = await fetchDbKeyEscrow(pubkey).catch(() => null)
  if (escrowCt) { const k = await keyFromCiphertext(escrowCt, pubkey); if (k) out.push(k) }
  return out
}

/**
 * Prova a decifrare il manifest corrente con le vecchie DB-key recuperabili.
 * Ritorna il manifest in chiaro se ci riesce (il chiamante lo ri-salva con la
 * DB-key attuale), altrimenti null.
 */
export async function recoverManifest(pubkey: string, loginMethod: LoginMethod): Promise<DriveManifest | null> {
  const ptr = await fetchDrivePointer(pubkey, loginMethod)
  if (!ptr) return null
  const res = await fetch(`${ptr.server.replace(/\/+$/, '')}/${ptr.sha256}`)
  if (!res.ok) return null
  const bytes = new Uint8Array(await res.arrayBuffer())
  for (const key of await candidateDbKeys(pubkey, loginMethod)) {
    try {
      const m = validateManifest(await decryptManifest(bytes, key))
      if (m) return m
    } catch { /* chiave errata: prova la prossima */ }
  }
  return null
}
