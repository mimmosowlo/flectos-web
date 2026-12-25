// C1, Sblocco della chiave Nostr con una passkey, via estensione WebAuthn PRF.
//
// Idea: una passkey (sbloccata col biometrico, Face/Touch ID o impronta) può produrre
// tramite l'estensione PRF un segreto deterministico di 32 byte, legato a quella
// credenziale + un salt fisso. Usiamo quel segreto come materiale per una chiave AES-GCM
// con cui cifriamo la privkey Nostr a riposo (IndexedDB/localStorage). Per sbloccare:
// biometrico → PRF → deriva AES → decifra la privkey → handoff al cryptoWorker.
//
// La chiave Nostr resta una nsec VERA (esportabile/portabile): la passkey è solo il
// lucchetto biometrico locale. Niente signer remoto → nessun problema di idle come NIP-46.
//
// MULTI-DISPOSITIVO (NIP-78): il blob cifrato vive in localStorage (per-device), ma la
// passkey sincronizza (iCloud/Google). Per entrare da un NUOVO device pubblichiamo il blob
// cifrato anche come evento Nostr kind 30078 (NIP-78), firmato con la nsec. Su un device
// vergine: passkey discoverable → dall'assertion ricaviamo la pubkey (userHandle) + il
// segreto PRF → scarichiamo l'evento dai relay → decifriamo. Il blob sui relay è inerte
// senza il biometrico (ct cifrato con chiave derivata dal PRF).
//
// Supporto (verificato 2026): Safari iOS/macOS 18.4+ (iCloud Keychain), Chrome/Edge ≥128
// (Windows Hello / Touch ID / Google Password Manager su Android). Il vero gate è il
// supporto PRF a runtime: se manca, le funzioni lanciano un errore e l'app fa fallback.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { getPublicKey, finalizeEvent, SimplePool } from 'nostr-tools'
import { useRelayStore } from '../../store/relayStore'
import { getCryptoWorker } from '../crypto/workerClient'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'
import { derivePasskeyKey } from '../crypto/passkeyKey'
import { isDesktop } from '../desktop/bridge'
import { b64UrlEncode, encodeHandoffToken } from '../desktop/passkeyHandoff'
import {
  aBase64, blobCorrente, daRiAvvolgere, nuovoSalt, saltDi,
  type BlobCifrato,
} from '../crypto/passkeyBlob'

// Salt FISSO passato a prf.eval.first: deve essere identico a enroll e unlock per
// ottenere lo stesso output PRF. NON è un segreto, è un separatore di dominio.
const PRF_SALT = new TextEncoder().encode('flectos-nostr-key-prf-v1')
// (il separatore di dominio della chiave della passkey vive in
// `crypto/passkeyKey.ts`, accanto alla derivazione: una sola copia, vedi FL-07)
const STORAGE_PREFIX = 'flectos-passkey-'
// NIP-78: kind 30078 (dati app, replaceable) + `d` tag che identifica il backup Flectos.
const BACKUP_KIND = 30078
const BACKUP_DTAG = 'flectos-passkey-backup-v1'

/**
 * Il blob locale: il ciphertext della privkey più i dati per aprirlo.
 *
 * `v` e `kdfSalt` arrivano da `crypto/passkeyBlob.ts` (FL-10) e dicono quale
 * derivazione usare. Un blob scritto prima di FL-10 non li ha, ed è la versione 1:
 * si apre con la derivazione storica, per sempre.
 */
interface PasskeyBlob extends BlobCifrato {
  loginMethod: LoginMethod
}

// --- base64 helpers (ArrayBuffer ⇄ string) ---
function abToB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}
function b64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n))
}

// --- storage (un blob cifrato per pubkey) ---
function blobKey(pubkey: string): string {
  return STORAGE_PREFIX + pubkey
}
function readBlob(pubkey: string): PasskeyBlob | null {
  const raw = localStorage.getItem(blobKey(pubkey))
  if (!raw) return null
  try {
    return JSON.parse(raw) as PasskeyBlob
  } catch {
    return null
  }
}
function writeBlob(pubkey: string, blob: PasskeyBlob): void {
  localStorage.setItem(blobKey(pubkey), JSON.stringify(blob))
}

// True se l'ambiente espone WebAuthn con platform authenticator. Il supporto PRF vero
// si conosce solo a runtime (enroll/unlock): in sua assenza le funzioni lanciano.
export function isPasskeySupported(): boolean {
  if (isDesktop()) return false
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator.credentials?.create === 'function'
  )
}

// Una passkey è registrata per questa identità?
export function hasPasskey(pubkey: string): boolean {
  return readBlob(pubkey) !== null
}

// Tutte le passkey registrate (per offrire lo sblocco nella schermata di login fredda).
export function listPasskeys(): { pubkey: string; credentialId: string }[] {
  const out: { pubkey: string; credentialId: string }[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (!k || !k.startsWith(STORAGE_PREFIX)) continue
    const pubkey = k.slice(STORAGE_PREFIX.length)
    const blob = readBlob(pubkey)
    if (blob) out.push({ pubkey, credentialId: blob.credentialId })
  }
  return out
}

export function clearPasskey(pubkey: string): void {
  localStorage.removeItem(blobKey(pubkey))
}

// La derivazione vive in `crypto/passkeyKey.ts` perche' la usa anche il crypto
// worker (FL-07): due copie che divergono renderebbero illeggibili i blob gia'
// scritti, e nessun test se ne accorgerebbe.
const deriveAesKey = derivePasskeyKey

// --- segreti generici protetti dalla passkey (#5) ---
// Stesso PRF, ma HKDF `info` DIVERSA da quella che protegge la nsec: la chiave che
// cifra la sessione NIP-46 non è la stessa che cifra la chiave privata. Domini
// separati → compromettere un uso non espone l'altro.
const HKDF_INFO_SECRET = new TextEncoder().encode('flectos-passkey-secret-v1')

/** Blob cifrato con la passkey: base64 di IV(12) || ciphertext. */
export interface PasskeySealed {
  credentialId: string
  iv: string
  ct: string
}

/**
 * Cifra un segreto arbitrario (stringa) richiedendo il biometrico. Il testo in
 * chiaro non tocca mai il disco: il chiamante persiste solo il PasskeySealed.
 * Lancia se il device non espone il PRF (il chiamante deve avere un fallback).
 */
export async function sealWithPasskey(plaintext: string, pubkey?: string): Promise<PasskeySealed> {
  if (!isPasskeySupported()) throw new Error(t('auth.error.prfUnsupported'))
  const allow = pubkey
    ? listPasskeys().filter((p) => p.pubkey === pubkey).map((p) => b64ToBytes(p.credentialId))
    : listPasskeys().map((p) => b64ToBytes(p.credentialId))
  const got = await getPrf(allow)
  if (!got) throw new Error(t('auth.error.prfUnsupported'))
  const aesKey = await deriveAesKey(got.prf, HKDF_INFO_SECRET)
  const iv = randomBytes(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, new TextEncoder().encode(plaintext))
  return { credentialId: got.credId, iv: abToB64(iv), ct: abToB64(ct) }
}

/** Inverso di sealWithPasskey: richiede il biometrico, ritorna il testo in chiaro. */
export async function openWithPasskey(sealed: PasskeySealed): Promise<string> {
  if (!isPasskeySupported()) throw new Error(t('auth.error.prfUnsupported'))
  const got = await getPrf([b64ToBytes(sealed.credentialId)])
  if (!got) throw new Error(t('auth.error.prfUnsupported'))
  const aesKey = await deriveAesKey(got.prf, HKDF_INFO_SECRET)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(sealed.iv) }, aesKey, b64ToBytes(sealed.ct))
  return new TextDecoder().decode(plain)
}

// Estrae il segreto PRF da un risultato WebAuthn (i tipi DOM non includono prf → cast).
function readPrf(cred: PublicKeyCredential): ArrayBuffer | undefined {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ext = cred.getClientExtensionResults() as any
  return ext?.prf?.results?.first as ArrayBuffer | undefined
}

// NB: non è (più) una questione di versione. Su iOS/iPadOS aggiornati il PRF c'è, ma
// SOLO con la passkey locale di iCloud Keychain. Se l'utente sceglie "usa un altro
// dispositivo" (QR/hybrid) o una chiave esterna, il PRF non viene restituito → questo
// errore. La passkey va creata/usata sul dispositivo stesso (sincronizzata via iCloud).
// Il testo vive nel dizionario, sotto `auth.error.prfUnsupported`, e si legge
// al momento del lancio. Una costante a livello di modulo lo congelerebbe nella
// lingua attiva all'import: dieci punti la sollevano, e dopo un cambio di
// lingua continuerebbero a mostrare quella precedente.

// Registra una passkey che protegge la privkey dell'identità `pubkey`.
// La registrazione richiede la nsec esplicitamente fornita dall’utente; durante
// la creazione iniziale è già disponibile per il backup. Il worker non esporta
// una chiave presente nella sessione per aggiungere una passkey.
export async function enrollPasskey(
  pubkey: string,
  loginMethod: LoginMethod,
  privkeyHex: string
): Promise<void> {
  if (!privkeyHex || getPublicKey(hexToBytes(privkeyHex)) !== pubkey) throw new Error(t('auth.error.keyInconsistent'))
  if (!isPasskeySupported()) throw new Error(t('auth.error.prfUnsupported'))

  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'FLECTOS' }, // rp.id omesso → dominio corrente
      // FL-56 (audit 2026-09-21, claude web-I05): lo userHandle È la pubkey Nostr, e
      // resta la pubkey Nostr. La scelta è obbligata, non pigra: non c'è un server
      // che tenga la mappa handle→identità, quindi l'identità deve viaggiare
      // NELL'handle. Allo sblocco discoverable (device nuovo: nessuna passkey
      // locale, nessun blob locale) la pubkey si ricava da qui, ed è l'unico dato
      // che nomina l'utente — serve a scaricare il blob NIP-78 giusto dai relay. Un
      // handle opaco e casuale romperebbe quel percorso, e per renderlo opaco
      // servirebbe un registro nostro handle→pubkey: un posto in più che sa chi sei,
      // cioè il contrario dello scopo.
      // Il costo, dichiarato: la pubkey vive nel portachiavi di piattaforma (iCloud
      // Keychain / Google Password Manager) accanto alla credenziale, e sincronizza
      // con esso — chi legge quel portachiavi vede il legame credenziale↔identità.
      // Non aggiunge nulla a ciò che i relay già vedono (la pubkey è nel percorso
      // dell'URL dell'inbox), e il blob sui relay è inerte senza il PRF.
      // `src/__tests__/userHandlePasskey.test.ts` tiene insieme le due metà della
      // decisione: chi volesse cambiare il formato dell'handle deve leggere qui, e
      // poi cambiare anche il test.
      user: {
        id: new Uint8Array(hexToBytes(pubkey)), // 32 byte, deterministico per identità
        name: `flectos:${pubkey.slice(0, 12)}`,
        displayName: 'Flectos',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 }, // ES256
        { type: 'public-key', alg: -257 }, // RS256
      ],
      authenticatorSelection: {
        // 'platform' OBBLIGATORIO: su iOS il PRF è restituito SOLO dall'autenticatore di
        // piattaforma (iCloud Keychain/Face ID). Senza, iOS può offrire chiave esterna o
        // "usa un altro dispositivo" (hybrid/QR) → quei percorsi NON restituiscono il PRF
        // → enroll fallito. Forzando platform creiamo una passkey iCloud con PRF, che poi
        // sincronizza sui device dello stesso Apple ID.
        authenticatorAttachment: 'platform',
        residentKey: 'required', // discoverable → login cross-device e a sessione fredda
        userVerification: 'required', // forza il biometrico
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      extensions: { prf: { eval: { first: PRF_SALT } } } as any,
    },
  })) as PublicKeyCredential | null
  if (!cred) throw new Error('Creazione passkey annullata')

  // Alcuni browser (Safari) non restituiscono il PRF al create(): serve un get().
  let prfOutput = readPrf(cred)
  if (!prfOutput) prfOutput = (await getPrf([cred.rawId]))?.prf
  if (!prfOutput) throw new Error(t('auth.error.prfUnsupported'))

  // FL-10: un salt nuovo per questo blob. È ciò che rende la derivazione
  // aggiornabile — il salt sta NEL blob, quindi la prossima versione non dovrà
  // indovinare con quali parametri sono stati scritti quelli già in giro.
  const kdfSalt = nuovoSalt()
  const aesKey = await deriveAesKey(prfOutput, undefined, kdfSalt)
  // Enrollment requires a secret explicitly supplied by the user. No worker export.
  const iv = randomBytes(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, new Uint8Array(hexToBytes(privkeyHex)))
  const ivB64 = abToB64(iv)
  const ctB64 = abToB64(ct)

  const blob: PasskeyBlob = {
    ...blobCorrente(abToB64(cred.rawId), ivB64, ctB64, aBase64(kdfSalt)),
    loginMethod,
  }
  writeBlob(pubkey, blob)
  // Backup multi-dispositivo (best-effort): se fallisce, lo sblocco locale funziona comunque.
  await publishBackup(blob, privkeyHex)
}

// Pubblica il blob cifrato come evento NIP-78 (kind 30078) firmato dal cryptoWorker,
// così un altro dispositivo con la passkey sincronizzata può recuperarlo. L'autore
// deriva dalla privkey nel worker (non serve la pubkey). Best-effort: non lancia.
async function publishBackup(blob: PasskeyBlob, privkeyHex?: string): Promise<void> {
  try {
    const relays = useRelayStore.getState().relays
    if (relays.length === 0) return
    const template = {
      kind: BACKUP_KIND,
      created_at: Math.floor(Date.now() / 1000),
      tags: [['d', BACKUP_DTAG]],
      content: JSON.stringify(blob),
    }
    // Firma in-worker (Impostazioni, #9) o con la chiave in-thread (creazione,
    // pre-login: il worker non ha ancora la chiave).
    const evt = privkeyHex
      ? finalizeEvent(template, hexToBytes(privkeyHex))
      : await getCryptoWorker().signEvent(template)
    const pool = new SimplePool()
    try {
      await Promise.any(pool.publish(relays, evt))
    } finally {
      pool.close(relays)
    }
  } catch {
    console.warn('[passkey] backup NIP-78 non pubblicato, funziona solo lo sblocco locale')
  }
}

// Rimuove il backup dai relay: sovrascrive l'evento replaceable (stesso kind+d-tag) con
// content vuoto → fetchBackup non troverà più nulla (JSON.parse('') fallisce → null).
// Best-effort (non lancia). Firma via cryptoWorker (privkey mai nel main thread, fix #9):
// `pubkey` è l'identità loggata di cui il worker detiene la chiave.
export async function deletePasskeyBackup(pubkey: string): Promise<void> {
  try {
    const relays = useRelayStore.getState().relays
    if (relays.length === 0) return
    const worker = getCryptoWorker()
    // 1) Tombstone: il kind:30078 è replaceable → un evento vuoto con lo stesso
    //    d-tag sostituisce il blob cifrato sui relay che rispettano NIP-33.
    const tombstone = await worker.signEvent({
      kind: BACKUP_KIND,
      created_at: Math.floor(Date.now() / 1000),
      tags: [['d', BACKUP_DTAG]],
      content: '', // tombstone: sostituisce il blob cifrato precedente
    })
    // 2) NIP-09 (kind:5): richiesta esplicita di CANCELLAZIONE. Il tombstone
    //    sostituisce, ma alcuni relay conservano le versioni precedenti dei
    //    replaceable: il delete request chiede di eliminarle davvero. Il tag "a"
    //    indirizza l'evento parametrizzato (kind:pubkey:d-tag), il tag "k" il kind.
    const deleteReq = await worker.signEvent({
      kind: 5,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['a', `${BACKUP_KIND}:${pubkey}:${BACKUP_DTAG}`],
        ['e', tombstone.id],
        ['k', String(BACKUP_KIND)],
      ],
      content: 'Backup passkey revocato',
    })
    const pool = new SimplePool()
    try {
      await Promise.any(pool.publish(relays, tombstone))
      // Best-effort: non tutti i relay onorano NIP-09, ma dove supportato
      // rimuove anche le versioni storiche del 30078.
      await Promise.any(pool.publish(relays, deleteReq)).catch(() => {})
    } finally {
      pool.close(relays)
    }
  } catch {
    console.warn('[passkey] backup NIP-78 non rimosso dai relay (resta solo locale)')
  }
}

// Recupera il blob di backup dai relay per una data identità (login da nuovo dispositivo).
async function fetchBackup(pubkey: string): Promise<PasskeyBlob | null> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return null
  const pool = new SimplePool()
  try {
    const evt = await pool.get(relays, {
      kinds: [BACKUP_KIND],
      authors: [pubkey],
      '#d': [BACKUP_DTAG],
    })
    if (!evt) return null
    return JSON.parse(evt.content) as PasskeyBlob
  } catch {
    return null
  } finally {
    pool.close(relays)
  }
}

// Esegue una get() WebAuthn e ritorna il segreto PRF, quale credenziale ha risposto e lo
// userHandle (= pubkey, impostato come user.id all'enroll; la decisione e il suo costo
// sono scritti in `enrollPasskey`, vedi FL-56). Con allowIds vuoto la get è
// "discoverable": l'autenticatore mostra le passkey sincronizzate anche su un device vergine.
async function getPrf(
  allowIds: BufferSource[]
): Promise<{ prf: ArrayBuffer; credId: string; userHandle?: string } | undefined> {
  // NB: nessun `hints: ['client-device']` e `allowCredentials` sempre presente
  // come array (vuoto `[]` su device vergine, o con le credenziali locali se
  // presenti). Su Brave Android + Proton Pass (Credential Manager), omettere
  // `allowCredentials` o aggiungere `hints: ['client-device']` faceva scattare
  // NoCredentialException ("Accedi in un altro modo · Visualizza opzioni").
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: allowIds.map((id) => ({ type: 'public-key' as const, id })),
      userVerification: 'required',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      extensions: { prf: { eval: { first: PRF_SALT } } } as any,
    },
  })) as PublicKeyCredential | null
  if (!assertion) return undefined
  const prf = readPrf(assertion)
  if (!prf) return undefined
  const uh = (assertion.response as AuthenticatorAssertionResponse).userHandle
  const userHandle = uh ? bytesToHex(new Uint8Array(uh)) : undefined
  return { prf, credId: abToB64(assertion.rawId), userHandle }
}

async function unlockPasskeyWithAllow(
  allowIds: BufferSource[],
  expectedPubkey?: string,
): Promise<{ pubkey: string; loginMethod: LoginMethod }> {
  if (!isPasskeySupported()) throw new Error(t('auth.error.prfUnsupported'))

  const local = listPasskeys()
  const got = await getPrf(allowIds)
  if (!got) throw new Error(t('auth.error.prfUnsupported'))

  // Identità: dallo userHandle (cross-device) o dalla credenziale locale che ha risposto.
  // FL-56: questa riga è il motivo per cui lo userHandle resta la pubkey grezza. Su un
  // device senza passkey locali `local` è vuoto, e l'unica identità disponibile è
  // quella dentro l'handle; il blob si scarica DOPO, per pubkey. Un handle opaco
  // renderebbe questa riga cieca.
  const pubkey = got.userHandle ?? local.find((p) => p.credentialId === got.credId)?.pubkey
  if (!pubkey) throw new Error(t('auth.error.passkeyIdentityUnknown'))
  if (expectedPubkey && pubkey !== expectedPubkey) throw new Error(t('auth.error.passkeyMismatch'))

  // Blob cifrato: quello locale è valido solo se cifrato dalla STESSA passkey
  // appena usata. Se l'utente ha creato una nuova passkey su un altro gestore o
  // dispositivo, il blob corrispondente sta sul backup NIP-78 dei relay.
  const localBlob = readBlob(pubkey)
  const blob = localBlob?.credentialId === got.credId ? localBlob : (await fetchBackup(pubkey))
  if (!blob) throw new Error(t('auth.error.keyBackupMissing'))

  const riavvolto = await sbloccaNelWorker(pubkey, blob, got.prf)

  // Cache locale: i prossimi sblocchi su questo device non rifanno il fetch dai relay
  // (e se la passkey è stata migrata a un altro gestore, aggiorna il blob in cache).
  // Si scrive DOPO lo sblocco riuscito — un blob che non si decifra non va cachato
  // come se fosse buono — e NON se lo sblocco ha già ri-avvolto il blob, altrimenti
  // questa riga rimetterebbe in cache la versione vecchia appena sostituita.
  if (!riavvolto && localBlob?.credentialId !== blob.credentialId) writeBlob(pubkey, blob)

  return { pubkey, loginMethod: blob.loginMethod }
}

// Sblocca una SPECIFICA identità protetta da passkey (per lo switch multi-account
// o il ripristino sessione: l'utente conferma col biometrico l'account scelto, non
// uno qualsiasi). Se il blob locale esiste punta alla sua credenziale, altrimenti
// get discoverable (`allowCredentials: []`) e verifica `expectedPubkey` prima del worker.
//
// FL-07: la chiave NON torna al chiamante. Il blob si decifra dentro il crypto
// worker, che la custodisce e la usa per firmare: da qui escono la pubkey e il
// metodo di login, cioè quello che serve per aprire la sessione.
export async function unlockWithPasskeyFor(pubkey: string): Promise<{
  pubkey: string
  loginMethod: LoginMethod
}> {
  const blob = readBlob(pubkey)
  const allow = blob ? [b64ToBytes(blob.credentialId)] : []
  return unlockPasskeyWithAllow(allow, pubkey)
}

// Sblocca una identità protetta da passkey (l'utente sceglie col biometrico).
// Funziona sia sul device che l'ha creata (blob in locale) sia su un NUOVO device (blob
// recuperato dai relay via NIP-78). Ritorna pubkey + loginMethod originali: la privkey
// resta nel worker (FL-07).
export async function unlockWithPasskey(): Promise<{
  pubkey: string
  loginMethod: LoginMethod
}> {
  const local = listPasskeys()
  return unlockPasskeyWithAllow(local.map((p) => b64ToBytes(p.credentialId)))
}

/**
 * Sblocca il blob della privkey DENTRO il crypto worker (FL-07).
 *
 * È l'unico punto in cui la privkey protetta da passkey viene decifrata, ed è
 * deliberatamente l'unico: la derivazione della chiave AES e la decifratura
 * stanno nel worker, che poi la custodisce. Qui non passa mai un hex.
 *
 * La verifica "la chiave decifrata è quella dell'identità attesa" la fa il
 * worker, prima di accettarla: è l'ultimo momento in cui può farla senza aver
 * già consegnato la chiave a JS.
 */
async function sbloccaNelWorker(pubkey: string, blob: PasskeyBlob, prfOutput: ArrayBuffer): Promise<boolean> {
  const result = await getCryptoWorker().unwrapPrivkeyWithPrf(
    prfOutput, b64ToBytes(blob.iv), b64ToBytes(blob.ct), pubkey, saltDi(blob), daRiAvvolgere(blob),
  )
  if (!result.rewrapped) return false
  const wrapped = result.rewrapped
  const migrated: PasskeyBlob = {
    ...blobCorrente(blob.credentialId, abToB64(wrapped.iv), abToB64(wrapped.ct), aBase64(wrapped.kdfSalt)),
    loginMethod: blob.loginMethod,
  }
  writeBlob(pubkey, migrated)
  await publishBackup(migrated)
  return true
}


/**
 * Rivela la privkey in chiaro di un'identità protetta da passkey.
 *
 * Esiste per UN solo chiamante — l'utente che preme "mostra la nsec" in
 * `IdentityPanel` — e resta sul main thread di proposito. Nascondere la chiave
 * al main thread mentre la si disegna a schermo sarebbe teatro: il percorso è
 * legittimo, esplicito e voluto dall'utente, quindi la scelta giusta non è
 * offuscarlo ma isolarlo, così che nessun ALTRO percorso possa usarlo per
 * sbaglio. `confinePrivkeyPasskey.test.ts` verifica che resti l'unico.
 */
export async function revealPrivkeyWithPasskey(pubkey: string): Promise<string> {
  if (!isPasskeySupported()) throw new Error(t('auth.error.prfUnsupported'))
  const blob = readBlob(pubkey) ?? (await fetchBackup(pubkey))
  if (!blob) throw new Error(t('auth.error.keyBackupMissing'))
  const got = await getPrf([b64ToBytes(blob.credentialId)])
  if (!got) throw new Error(t('auth.error.prfUnsupported'))
  const aesKey = await deriveAesKey(got.prf, undefined, saltDi(blob))
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(blob.iv) },
    aesKey,
    b64ToBytes(blob.ct)
  )
  const privkeyHex = bytesToHex(new Uint8Array(plain))
  if (getPublicKey(hexToBytes(privkeyHex)) !== pubkey) throw new Error(t('auth.error.keyInconsistent'))
  return privkeyHex
}

/**
 * Authorizes Flectos Desktop via WebAuthn PRF in the system browser.
 * Plaintext key stays inside the crypto worker and leaves only encrypted to `desktopPubRaw`.
 */
export async function authorizeDesktopWithPasskey(
  desktopPubRaw: Uint8Array,
  sessionId: string,
): Promise<{ token: string; pubkey: string; loginMethod: 'generated' | 'nsec' }> {
  if (!isPasskeySupported()) throw new Error(t('auth.error.prfUnsupported'))
  const local = listPasskeys()
  const got = await getPrf(local.map((p) => b64ToBytes(p.credentialId)))
  if (!got) throw new Error(t('auth.error.prfUnsupported'))

  const pubkey = got.userHandle ?? local.find((p) => p.credentialId === got.credId)?.pubkey
  if (!pubkey) throw new Error(t('auth.error.passkeyIdentityUnknown'))

  const localBlob = readBlob(pubkey)
  const blob = localBlob?.credentialId === got.credId ? localBlob : (await fetchBackup(pubkey))
  if (!blob) throw new Error(t('auth.error.keyBackupMissing'))

  const handoff = await getCryptoWorker().handoffPrivkeyWithPrf(
    got.prf,
    b64ToBytes(blob.iv),
    b64ToBytes(blob.ct),
    pubkey,
    desktopPubRaw,
    sessionId,
    saltDi(blob),
  )
  const loginMethod: 'generated' | 'nsec' = blob.loginMethod === 'generated' ? 'generated' : 'nsec'
  const token = encodeHandoffToken({
    s: sessionId.toLowerCase(),
    p: handoff.pubkey.toLowerCase(),
    m: loginMethod,
    e: b64UrlEncode(new Uint8Array(handoff.ephemPub)),
    i: b64UrlEncode(new Uint8Array(handoff.iv)),
    c: b64UrlEncode(new Uint8Array(handoff.ct)),
  })
  return { token, pubkey: handoff.pubkey, loginMethod }
}
