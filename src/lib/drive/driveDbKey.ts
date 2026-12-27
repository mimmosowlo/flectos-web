// DB-key CANONICA del Drive, convergenza tra tutti i metodi di login.
//
// Prima della convergenza la DB-key (AES-GCM del manifest) dipendeva dal login:
// - login locali (nsec/passkey): HKDF deterministica dalla privkey;
// - login remoti (NIP-07/NIP-46): chiave random in ESCROW sui relay
//   (kind:30078, d-tag "flectos/dbkey", content = NIP-44 self della key hex).
// Conseguenza: un Drive scritto con un metodo era illeggibile per l'altro, e la
// scrittura sovrascriveva il puntatore (replaceable) → il Drive "spariva" tra metodi.
//
// REGOLA DI CONVERGENZA, IDENTICA su web e Android (DriveRepository.driveDbKey),
// deve restare allineata:
// 1. L'ESCROW è la chiave canonica: se presente, OGNI login la adotta in lettura
//    e scrittura (tutti i login sanno fare NIP-44 self: locali con la privkey,
//    remoti via signer).
// 2. Escrow ASSENTE (provato da EOSE, mai su semplice timeout):
//    - login LOCALE → seed col valore HKDF: preserva l'eventuale Drive HKDF già
//      esistente SENZA re-encrypt (l'escrow ora contiene la chiave giusta);
//    - login REMOTO → seed random SOLO se non esiste alcun Drive: se il Drive
//      esiste è stato scritto con una chiave che il remoto non può conoscere
//      (HKDF di una sessione locale) → generare ombreggerebbe quella chiave.
//      Abort, non generare.
// 3. Escrow IRRAGGIUNGIBILE (nessun EOSE): NON pubblicare mai (si ombreggerebbe
//    un escrow reale non ancora visto, stesso invariante del vecchio
//    resolveRemoteDbKey su Timeout). Fallback in sola lettura alla chiave di
//    sessione, senza cacharla: la prossima operazione riprova la convergenza.
// 4. CONFLITTO (escrow presente ma il manifest corrente non si decifra con essa,
//    o escrow illeggibile): il puntatore corrente (created_at massimo) è
//    autorevole. Si prova la lista di chiavi candidate (HKDF se locale, blob
//    at-rest, escrow) sul blob del manifest corrente; la vincente viene ADOTTATA
//    (cache) e ripubblicata come escrow, così ogni login converge sulla stessa
//    chiave. Se nessuna candidata decifra il manifest corrente, quel manifest è
//    irrecuperabile per chiunque (chiavi perse), ma questa logica non
//    SOVRASCRIVE mai il puntatore: nessuna perdita aggiuntiva.

import { hexToBytes, bytesToHex } from '@noble/hashes/utils.js'
import { useAuthStore, type LoginMethod } from '../../store/authStore'
import { getCryptoWorker } from '../crypto/workerClient'
import { getDbKey } from '../crypto/keys'
import { isRemoteLogin } from '../nostr/remoteSigner'
import { fetchDbKeyEscrowStatus, publishDbKeyEscrowAny } from '../nostr/dbKeyEscrow'
import { encryptSelf, decryptSelf } from '../nostr/nip51Mute'
import { fetchDrivePointerEx } from './pointer'
import { decryptManifest, validateManifest, type DriveManifest } from './manifest'

const HEX64 = /^[0-9a-f]{64}$/i
const BLOB_PREFIX = 'flectos-dbkey-'

// Chiave canonica risolta per l'identità corrente. Cache di sessione: la
// risoluzione tocca relay ed eventualmente il signer, non si ripete a ogni op.
// NON cachiamo i fallback da 'unreachable': appena la rete torna, la prossima
// operazione deve poter convergere davvero (chiave di escrow, non ripiego).
let _driveKey: CryptoKey | null = null
let _driveKeyFor: string | null = null

export function clearDriveDbKey(): void {
  _driveKey = null
  _driveKeyFor = null
}

function isLocal(m: LoginMethod): boolean {
  return m === 'generated' || m === 'nsec'
}

async function importAesKey(hex: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw', hexToBytes(hex) as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'],
  )
}

/**
 * Una chiave candidata con il ciphertext di escrow da pubblicare se vince.
 *
 * `escrowCt` è già pronto e non un `hex`: pubblicare l'escrow significa cifrare
 * la chiave verso sé, e per la candidata HKDF quel ciphertext lo costruisce il
 * worker (FL-07), così il valore della chiave non arriva al main thread. Per le
 * candidate che ARRIVANO da un ciphertext (blob at-rest, escrow) l'hex è già qui
 * per costruzione.
 */
interface ChiaveCandidata {
  key: CryptoKey
  escrowCt: string
}

/**
 * Chiavi candidate per la risoluzione dei conflitti. Ordine: HKDF (se locale),
 * blob at-rest di questo browser, escrow sui relay. Parità Android
 * `candidateDbKeys`.
 */
async function candidateKeys(pubkey: string, loginMethod: LoginMethod): Promise<ChiaveCandidata[]> {
  const out: ChiaveCandidata[] = []
  // Le candidate che portano un hex si deduplicano per valore: due sorgenti
  // possono contenere la stessa chiave, e ritentarla è lavoro inutile. La
  // candidata HKDF non ha un hex da confrontare — è il punto del fix — quindi se
  // coincidesse con una delle altre verrebbe provata due volte: una decifratura
  // in più, stesso esito.
  const seen = new Set<string>()
  const pushHex = async (hex: string) => {
    const clean = hex.trim().toLowerCase()
    if (!HEX64.test(clean) || seen.has(clean)) return
    seen.add(clean)
    try {
      out.push({ key: await importAesKey(clean), escrowCt: await encryptSelf(clean, pubkey, loginMethod) })
    } catch { /* chiave non importabile, o signer non disponibile */ }
  }
  // 1) HKDF: un Drive creato prima della convergenza da un login locale è cifrato così.
  if (isLocal(loginMethod)) {
    try {
      const w = getCryptoWorker()
      const key = await w.deriveDbKey()
      out.push({ key, escrowCt: await w.dbKeyEscrowCiphertext(pubkey) })
    } catch { /* privkey non ancora nel worker */ }
  }
  // 2) Blob at-rest in localStorage (login remoti precedenti su questo browser).
  if (typeof localStorage !== 'undefined') {
    for (const k of Object.keys(localStorage).filter((k) => k.startsWith(BLOB_PREFIX))) {
      const ct = localStorage.getItem(k)
      if (!ct) continue
      try { await pushHex(await decryptSelf(ct, pubkey, loginMethod)) } catch { /* non decifrabile ora */ }
    }
  }
  // 3) Escrow sui relay (la chiave che un altro device ha reso canonica). Si
  // ripubblica il ciphertext letto: è già la chiave cifrata verso sé, e
  // ri-cifrarla costerebbe un giro dal signer (per i login remoti, una
  // operazione dell'utente) senza cambiare il contenuto.
  const esc = await fetchDbKeyEscrowStatus(pubkey)
  if (esc.status === 'found') {
    try {
      const clean = (await decryptSelf(esc.ct, pubkey, loginMethod)).trim().toLowerCase()
      if (HEX64.test(clean) && !seen.has(clean)) {
        seen.add(clean)
        out.push({ key: await importAesKey(clean), escrowCt: esc.ct })
      }
    } catch { /* signer non disponibile */ }
  }
  return out
}

/** Esito della convergenza sul puntatore corrente (regola 4). */
export interface ConvergenceResult {
  key: CryptoKey
  manifest: DriveManifest | null // null se il blob corrente non scaricabile/validabile
}

/**
 * Regola 4: il puntatore corrente è autorevole. Scarica il blob del manifest
 * corrente, prova le chiavi candidate, ADOTTA la vincente (cache della chiave
 * canonica) e ripubblica l'escrow col suo valore (idempotente, best-effort).
 * Ritorna null se il puntatore non è leggibile o nessuna candidata decifra.
 * Parità Android `convergeFromCurrentPointer` + `recoverManifest`.
 */
export async function convergeOnCurrentPointer(pubkey: string, loginMethod: LoginMethod): Promise<ConvergenceResult | null> {
  const pf = await fetchDrivePointerEx(pubkey, loginMethod)
  if (pf.status !== 'ok') return null
  let bytes: Uint8Array
  try {
    const res = await fetch(`${pf.pointer.server.replace(/\/+$/, '')}/${pf.pointer.sha256}`)
    if (!res.ok) return null
    bytes = new Uint8Array(await res.arrayBuffer())
  } catch {
    return null
  }
  for (const c of await candidateKeys(pubkey, loginMethod)) {
    let manifest: DriveManifest | null = null
    try { manifest = validateManifest(await decryptManifest(bytes, c.key)) } catch { manifest = null }
    if (!manifest) continue
    // Vincente: adotta e convergi l'escrow sul suo valore. Il ciphertext è già
    // pronto (per la candidata HKDF l'ha costruito il worker): non serve il
    // valore grezzo della chiave per pubblicarlo.
    try {
      await publishDbKeyEscrowAny(loginMethod, c.escrowCt)
    } catch { /* relays giù: la convergenza si completa alla prossima occasione */ }
    _driveKey = c.key
    _driveKeyFor = pubkey
    return { key: c.key, manifest }
  }
  return null
}

/**
 * DB-key canonica del Drive per l'identità corrente. Stessa regola per tutti i
 * metodi di login (parità Android `driveDbKey`). `null` = chiave non
 * determinabile adesso (offline senza fallback, o Drive esistente con chiave
 * non conoscibile da questo login).
 */
export async function resolveDriveDbKey(): Promise<CryptoKey | null> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  if (!publicKey) return null
  if (_driveKey && _driveKeyFor === publicKey) return _driveKey

  const esc = await fetchDbKeyEscrowStatus(publicKey)

  if (esc.status === 'found') {
    try {
      const hex = (await decryptSelf(esc.ct, publicKey, loginMethod)).trim().toLowerCase()
      if (HEX64.test(hex)) {
        _driveKey = await importAesKey(hex)
        _driveKeyFor = publicKey
        return _driveKey
      }
    } catch { /* escrow non decifrabile con questo signer */ }
    // Escrow presente ma illeggibile: il puntatore è autorevole (regola 4).
    const conv = await convergeOnCurrentPointer(publicKey, loginMethod)
    return conv?.key ?? null
  }

  if (esc.status === 'absent') {
    // Assenza PROVATA (EOSE dai relay): nessun escrow esiste → seed sicuro.
    let seedKey: CryptoKey | null = null
    // Ciphertext di escrow pronto da pubblicare. Può mancare (signer remoto che
    // non risponde) senza invalidare la chiave: resta valida per questo device,
    // esattamente come prima.
    let escrowCt: string | null = null
    if (isLocal(loginMethod)) {
      // HKDF: preserva l'eventuale Drive HKDF esistente senza re-encrypt. Sia la
      // chiave sia il ciphertext si costruiscono nel worker (FL-07): il valore
      // grezzo della chiave non serve al main thread per pubblicare l'escrow.
      try {
        const w = getCryptoWorker()
        seedKey = await w.deriveDbKey()
        escrowCt = await w.dbKeyEscrowCiphertext(publicKey)
      } catch { seedKey = null }
    } else {
      // Remoto: random solo se il Drive non esiste affatto. Se esiste, la sua
      // chiave è inconoscibile per questo login → generare la ombreggerebbe.
      const pf = await fetchDrivePointerEx(publicKey, loginMethod)
      if (pf.status === 'absent') {
        const seedHex = bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
        try { seedKey = await importAesKey(seedHex) } catch { seedKey = null }
        if (seedKey) {
          try { escrowCt = await encryptSelf(seedHex, publicKey, loginMethod) } catch { escrowCt = null }
        }
      }
    }
    if (!seedKey) return null
    if (escrowCt) {
      try {
        await publishDbKeyEscrowAny(loginMethod, escrowCt)
      } catch { /* best-effort: la chiave resta valida per questo device */ }
    }
    _driveKey = seedKey
    _driveKeyFor = publicKey
    return _driveKey
  }

  // 'unreachable': nessuna certezza sull'escrow → MAI pubblicare (regola 3).
  // Fallback in sola lettura alla chiave di sessione (HKDF per i login locali,
  // chiave at-rest per i remoti se risolta all'avvio). Non cachata.
  return getDbKey()
}

/** True se il Drive può provare a caricarsi (gate UI, sincrono). */
export function driveKeyAvailable(): boolean {
  const { loginMethod } = useAuthStore.getState()
  // Login remoti: la chiave arriva dall'escrow via signer, anche con at-rest off.
  return getDbKey() !== null || isRemoteLogin(loginMethod)
}
