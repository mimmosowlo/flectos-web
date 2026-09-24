// Cifratura at-rest per login con signer esterno (NIP-07/NIP-46), #12.
//
// Con signer remoto la privkey non tocca l'app, quindi non si può derivare la DB key
// come per nsec/generated. Qui la DB key è casuale (256 bit) e custodita cifrata verso
// sé stessi (NIP-44 self-encrypt) dal signer: il blob cifrato vive in localStorage,
// inutile senza il signer. All'avvio si chiede al signer di ri-decifrarla.
//
// SICUREZZA/AFFIDABILITÀ: lo sblocco richiede un'op col signer (possibile popup su
// NIP-07, round-trip col bunker su NIP-46, che può essere lento/fragile). Perciò è
// avvolto in un TIMEOUT: se non completa, si DEGRADA in chiaro (come oggi) senza mai
// bloccare il caricamento dei messaggi. Default ON, opt-out da Impostazioni.

import { getSigner, getFreshNip46Signer } from './remoteSigner'
import { fetchDbKeyEscrowStatus, ensureDbKeyEscrow } from './dbKeyEscrow'
import { setDbKeyFromRawHex, clearDbKey, getDbKey } from '../crypto/keys'
import { useAtRestStore } from '../../store/atRestStore'
import { rewriteAllPlaintext } from '../db/database'
import { fetchDrivePointerEx } from '../drive/pointer'
import { useSettingsStore } from '../../store/settingsStore'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'
import { registraSbloccoAtRest } from '../metriche/raccolta'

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

// Decisione PURA su dove prendere la DB-key, isolata per i test: è l'invariante
// anti-data-loss di #13. Regola d'oro: si GENERA una chiave nuova solo quando non
// c'è NESSUNA prova che ne esista già una, blob locale assente E escrow che ha
// PROVATO l'assenza (relay raggiunti). Qualsiasi incertezza (escrow irraggiungibile,
// o blob locale presente ma non decifrato adesso) → 'abort', mai generare.
export type DbKeyPlan = 'use-local' | 'recover-escrow' | 'generate' | 'abort'
export function planDbKeySource(
  localBlobPresent: boolean,
  localDecrypted: boolean,
  escrowStatus: 'found' | 'absent' | 'unreachable'
): DbKeyPlan {
  if (localBlobPresent && localDecrypted) return 'use-local'
  if (escrowStatus === 'found') return 'recover-escrow'
  if (escrowStatus === 'absent' && !localBlobPresent) return 'generate'
  return 'abort'
}

async function doSetup(pubkey: string, loginMethod: 'nip07' | 'nip46'): Promise<void> {
  const signer = await signerFor(loginMethod)
  const localCt = localStorage.getItem(blobKey(pubkey))
  let keyHex: string | null = null
  let ctForEscrow: string | null = null // ciphertext da assicurare sui relay (null = già presente)

  // 1) localStorage (veloce, offline). Se il signer fallisce (timeout NIP-46,
  //    popup NIP-07 chiuso) il decrypt lancia: NON scartiamo il blob e NON
  //    genereremo mai una chiave nuova finché `localCt` esiste (vedi sotto) - 
  //    sarebbe un fallimento TRANSITORIO, sovrascrivere = perdita dati (#13).
  if (localCt) {
    try {
      keyHex = await signer.nip44.decrypt(pubkey, localCt)
      ctForEscrow = localCt
    } catch { /* signer indisponibile o blob corrotto: si prova l'escrow, mai generare */ }
  }

  // 2) Escrow sui relay: ripristino dopo pulizia browser / altro dispositivo. Il
  //    ciphertext è decifrabile solo dal nostro signer. Tri-stato per distinguere
  //    "assente davvero" da "irraggiungibile" (#13).
  if (!keyHex) {
    const escrow = await fetchDbKeyEscrowStatus(pubkey)
    const plan = planDbKeySource(localCt != null, false, escrow.status)
    if (plan === 'recover-escrow' && escrow.status === 'found') {
      // Un decrypt fallito qui è un problema di SIGNER, non assenza: lascia
      // propagare l'errore (niente generazione, niente sovrascrittura).
      keyHex = await signer.nip44.decrypt(pubkey, escrow.ct)
      localStorage.setItem(blobKey(pubkey), escrow.ct) // ripristina copia locale
      ctForEscrow = null // già sui relay
    } else if (plan === 'generate') {
      // Assenza POSITIVA (relay raggiunti + EOSE, nessun evento) E nessun blob
      // locale: solo qui è sicuro dire "utente nuovo" → chiave casuale.
      // CONVERGENZA DRIVE (parità Android seedEscrow): se un Drive esiste già
      // (puntatore presente) è stato scritto con una chiave che questo login
      // remoto NON può conoscere (es. HKDF di un login locale). Generare e
      // pubblicare un escrow random la OMBREGGEREBBE (kind:30078 replaceable,
      // il created_at maggiore vince) → Drive illeggibile. Abort: niente chiave
      // at-rest finché un login locale non seeda l'escrow col valore giusto.
      const dp = await fetchDrivePointerEx(pubkey, loginMethod)
      if (dp.status !== 'absent') {
        throw new Error(
          t('nostr.error.driveKeyUnknown')
        )
      }
      keyHex = bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
      const ct = await signer.nip44.encrypt(pubkey, keyHex)
      localStorage.setItem(blobKey(pubkey), ct)
      ctForEscrow = ct
    } else {
      // 'abort': escrow irraggiungibile, o blob locale presente ma non decifrato.
      // NON sappiamo se una chiave esiste → MAI generare. Si degrada in chiaro per
      // questa sessione e si ritenta al prossimo avvio.
      throw new Error(
        t('nostr.error.atRestKeyUnrecoverable')
      )
    }
  }

  await setDbKeyFromRawHex(keyHex) // valida il formato ed espone la key + rehydrate

  // Assicura l'escrow sui relay (migrazione idempotente, best-effort, non bloccante).
  if (ctForEscrow) void ensureDbKeyEscrow(pubkey, signer, ctForEscrow)
}

/**
 * Sblocca/crea la DB key at-rest per un login remoto, con timeout. No-op per login con
 * chiave locale o se l'utente ha disattivato (opt-out). Non lancia mai: al fallimento
 * la DB key resta null → dati in chiaro, nessun blocco (comportamento pre-#12).
 */
export async function ensureRemoteDbKeyReady(pubkey: string, loginMethod: LoginMethod): Promise<void> {
  if (!isRemote(loginMethod)) return
  // FL-06: il flag va impostato PRIMA dell'uscita per opt-out, altrimenti per un
  // login remoto senza cifratura resterebbe il valore precedente (o il default) e
  // le scritture verrebbero rinviate in attesa di una chiave che non arriverà mai.
  useAtRestStore.getState().setRichiesta(useSettingsStore.getState().encryptAtRestRemote)
  if (!useSettingsStore.getState().encryptAtRestRemote) return
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('signer timeout')), SETUP_TIMEOUT_MS)
  )
  // §5, metrica 7: dal tentativo alla DB key pronta (o al degrado). Si misura
  // ANCHE il fallimento, perché il tasso di degrado è la metà che conta: uno
  // sblocco lento è un fastidio, uno sblocco che rinuncia in silenzio è una
  // promessa non mantenuta. In memoria, non esce dal dispositivo.
  const t0 = performance.now()
  try {
    await Promise.race([doSetup(pubkey, loginMethod), timeout])
    useAtRestStore.getState().segnalaAttiva()
    registraSbloccoAtRest(performance.now() - t0, true)
  } catch (e) {
    // Il degrado in chiaro resta la scelta giusta, bloccare l'app perché un
    // relay non risponde sarebbe peggio, ma finora l'unica traccia era questo
    // console.warn. L'utente ha l'opzione ACCESA e i suoi messaggi finiscono in
    // chiaro: deve poterlo sapere, quindi lo stato va nella postura privacy.
    console.warn('[remoteDbKey] sblocco at-rest fallito/timeout, resto in chiaro:', e)
    useAtRestStore.getState().segnalaDegrado(e instanceof Error ? e.message : String(e))
    clearDbKey()
    registraSbloccoAtRest(performance.now() - t0, false)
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
  if (!getDbKey()) throw new Error(t('nostr.error.atRestLocked'))
  await rewriteAllPlaintext()
  clearDbKey()
  localStorage.removeItem(blobKey(pubkey))
  // Opt-out deliberato: non è il guasto che segnala `degradato`. L'esposizione
  // continua a comparire nella postura, ma come `at-rest-spento`.
  useAtRestStore.getState().segnalaAttiva()
}
