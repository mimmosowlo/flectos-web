// Cifratura at-rest per login con signer esterno (NIP-07/NIP-46) — #12.
//
// Con signer remoto la privkey non tocca l'app, quindi non si può derivare la DB key
// come per nsec/generated. Qui la DB key è casuale (256 bit) e custodita cifrata verso
// sé stessi (NIP-44 self-encrypt) dal signer: il blob cifrato vive in localStorage,
// inutile senza il signer. All'avvio si chiede al signer di ri-decifrarla.
//
// SICUREZZA/AFFIDABILITÀ: lo sblocco richiede un'op col signer (possibile popup su
// NIP-07, round-trip col bunker su NIP-46 — che può essere lento/fragile). Perciò è
// avvolto in un TIMEOUT: se non completa, si DEGRADA in chiaro (come oggi) senza mai
// bloccare il caricamento dei messaggi. Default ON, opt-out da Impostazioni.

import { getSigner, getFreshNip46Signer } from './remoteSigner'
import { fetchDbKeyEscrow, ensureDbKeyEscrow } from './dbKeyEscrow'
import { setDbKeyFromRawHex, clearDbKey, getDbKey } from '../crypto/keys'
import { rewriteAllPlaintext } from '../db/database'
import { useSettingsStore } from '../../store/settingsStore'
import { bytesToHex } from '@noble/hashes/utils'
import type { LoginMethod } from '../../store/authStore'

const BLOB_PREFIX = 'flectos-dbkey-'
const SETUP_TIMEOUT_MS = 8000

const blobKey = (pubkey: string) => BLOB_PREFIX + pubkey
export const hasRemoteDbKeyBlob = (pubkey: string) => localStorage.getItem(blobKey(pubkey)) != null

function isRemote(m: LoginMethod): m is 'nip07' | 'nip46' {
  return m === 'nip07' || m === 'nip46'
}

async function signerFor(loginMethod: 'nip07' | 'nip46') {
  return loginMethod === 'nip46' ? getFreshNip46Signer() : getSigner('nip07')
}

async function doSetup(pubkey: string, loginMethod: 'nip07' | 'nip46'): Promise<void> {
  const signer = await signerFor(loginMethod)
  let ct: string | null = localStorage.getItem(blobKey(pubkey))
  let keyHex: string | null = null
  let recoveredFromEscrow = false

  // 1) localStorage (veloce, offline).
  if (ct) {
    try { keyHex = await signer.nip44.decrypt(pubkey, ct) } catch { ct = null }
  }
  // 2) Escrow sui relay: ripristina la chiave dopo una pulizia del browser / su un
  //    altro dispositivo. Il ciphertext è decifrabile solo dal nostro signer.
  if (!keyHex) {
    const escrowCt = await fetchDbKeyEscrow(pubkey).catch(() => null)
    if (escrowCt) {
      try {
        keyHex = await signer.nip44.decrypt(pubkey, escrowCt)
        ct = escrowCt
        localStorage.setItem(blobKey(pubkey), ct) // ripristina la copia locale
        recoveredFromEscrow = true
      } catch { /* escrow non nostro/illeggibile */ }
    }
  }
  // 3) Nessuna copia recuperabile: nuova chiave casuale.
  if (!keyHex) {
    keyHex = bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
    ct = await signer.nip44.encrypt(pubkey, keyHex)
    localStorage.setItem(blobKey(pubkey), ct)
  }

  await setDbKeyFromRawHex(keyHex) // valida il formato ed espone la key + rehydrate

  // Assicura l'escrow sui relay (migrazione idempotente). Non bloccante. Se l'abbiamo
  // appena recuperato dall'escrow, esiste già → salta.
  if (ct && !recoveredFromEscrow) void ensureDbKeyEscrow(pubkey, signer, ct)
}

/**
 * Sblocca/crea la DB key at-rest per un login remoto, con timeout. No-op per login con
 * chiave locale o se l'utente ha disattivato (opt-out). Non lancia mai: al fallimento
 * la DB key resta null → dati in chiaro, nessun blocco (comportamento pre-#12).
 */
export async function ensureRemoteDbKeyReady(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  if (!isRemote(loginMethod)) return
  if (!useSettingsStore.getState().encryptAtRestRemote) return
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('signer timeout')), SETUP_TIMEOUT_MS)
  )
  try {
    await Promise.race([doSetup(pubkey, loginMethod), timeout])
  } catch (e) {
    console.warn('[remoteDbKey] sblocco at-rest fallito/timeout, resto in chiaro:', e)
    clearDbKey()
  }
}

/**
 * Opt-out (#12): riporta in chiaro i dati locali. Decifra e riscrive tutto con la DB
 * key corrente, poi azzera la key e il blob del signer. Da chiamare mentre la key è
 * ancora disponibile. Dopo, gli avvii non richiedono più il signer per i dati locali.
 */
export async function downgradeRemoteAtRest(pubkey: string): Promise<void> {
  // Serve la DB key CORRENTE per decifrare prima di riscrivere in chiaro. Se manca
  // (sblocco all'avvio fallito), NON rimuovere il blob: orfaneremmo i dati cifrati
  // rendendoli illeggibili. Si lancia → il chiamante lascia l'opzione attiva.
  if (!getDbKey()) throw new Error('Cifratura at-rest non sbloccata: riprova più tardi')
  await rewriteAllPlaintext()
  clearDbKey()
  localStorage.removeItem(blobKey(pubkey))
}
