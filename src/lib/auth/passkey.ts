// C1 — Sblocco della chiave Nostr con una passkey, via estensione WebAuthn PRF.
//
// Idea: una passkey (sbloccata col biometrico, Face/Touch ID o impronta) può produrre
// tramite l'estensione PRF un segreto deterministico di 32 byte, legato a quella
// credenziale + un salt fisso. Usiamo quel segreto come materiale per una chiave AES-GCM
// con cui cifriamo la privkey Nostr a riposo (IndexedDB/localStorage). Per sbloccare:
// biometrico → PRF → deriva AES → decifra la privkey → handoff al cryptoWorker.
//
// La chiave Nostr resta una nsec VERA (esportabile/portabile): la passkey è solo il
// lucchetto biometrico locale. Niente signer remoto, niente relay — quindi nessun
// problema di idle/affidabilità come con i bunker NIP-46.
//
// Supporto (verificato 2026): Safari iOS/macOS 18.4+ (iCloud Keychain), Chrome/Edge ≥128
// (Windows Hello / Touch ID / Google Password Manager su Android). Il vero gate è il
// supporto PRF a runtime: se manca, le funzioni lanciano un errore e l'app fa fallback.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils'
import { getPublicKey } from 'nostr-tools'
import type { LoginMethod } from '../../store/authStore'

// Salt FISSO passato a prf.eval.first: deve essere identico a enroll e unlock per
// ottenere lo stesso output PRF. NON è un segreto, è un separatore di dominio.
const PRF_SALT = new TextEncoder().encode('flectos-nostr-key-prf-v1')
const HKDF_INFO = new TextEncoder().encode('flectos-passkey-aes-gcm-v1')
const STORAGE_PREFIX = 'flectos-passkey-'

interface PasskeyBlob {
  credentialId: string // base64
  iv: string // base64
  ct: string // base64 — privkey hex cifrata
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

// Deriva la chiave AES-GCM dal segreto PRF (HKDF-SHA256 per separazione di dominio).
async function deriveAesKey(prfOutput: ArrayBuffer): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: HKDF_INFO },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

// Estrae il segreto PRF da un risultato WebAuthn (i tipi DOM non includono prf → cast).
function readPrf(cred: PublicKeyCredential): ArrayBuffer | undefined {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ext = cred.getClientExtensionResults() as any
  return ext?.prf?.results?.first as ArrayBuffer | undefined
}

const PRF_UNSUPPORTED =
  'Questo dispositivo/browser non supporta lo sblocco biometrico (serve iOS/macOS 18.4+ o Chrome/Edge ≥128).'

// Registra una passkey che protegge `privkeyHex` per l'identità `pubkey`.
export async function enrollPasskey(
  pubkey: string,
  privkeyHex: string,
  loginMethod: LoginMethod
): Promise<void> {
  if (!isPasskeySupported()) throw new Error(PRF_UNSUPPORTED)

  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'FLECTOS' }, // rp.id omesso → dominio corrente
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
        residentKey: 'preferred', // discoverable → sblocco anche a sessione fredda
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
  if (!prfOutput) throw new Error(PRF_UNSUPPORTED)

  const aesKey = await deriveAesKey(prfOutput)
  const iv = randomBytes(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, new Uint8Array(hexToBytes(privkeyHex)))

  writeBlob(pubkey, {
    credentialId: abToB64(cred.rawId),
    iv: abToB64(iv),
    ct: abToB64(ct),
    loginMethod,
  })
}

// Esegue una get() WebAuthn e ritorna il segreto PRF + quale credenziale ha risposto
// (undefined se annullata o PRF non supportato).
async function getPrf(
  allowIds: BufferSource[]
): Promise<{ prf: ArrayBuffer; credId: string } | undefined> {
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
  return { prf, credId: abToB64(assertion.rawId) }
}

// Sblocca una qualsiasi identità protetta da passkey (l'utente sceglie col biometrico).
// Ritorna privkey + pubkey + loginMethod originale. Usato sia al login freddo sia nel
// banner di ripristino (che poi verifica la corrispondenza con la pubkey attesa).
export async function unlockWithPasskey(): Promise<{
  pubkey: string
  privkeyHex: string
  loginMethod: LoginMethod
}> {
  if (!isPasskeySupported()) throw new Error(PRF_UNSUPPORTED)
  const passkeys = listPasskeys()
  if (passkeys.length === 0) throw new Error('Nessuna passkey registrata su questo dispositivo')

  const got = await getPrf(passkeys.map((p) => b64ToBytes(p.credentialId)))
  if (!got) throw new Error(PRF_UNSUPPORTED)

  // Individua il blob corrispondente alla credenziale che ha risposto.
  const match = passkeys.find((p) => p.credentialId === got.credId) ?? passkeys[0]
  const blob = readBlob(match.pubkey)
  if (!blob) throw new Error('Passkey non più valida — registrala di nuovo')

  const aesKey = await deriveAesKey(got.prf)
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(blob.iv) },
    aesKey,
    b64ToBytes(blob.ct)
  )
  const privkeyHex = bytesToHex(new Uint8Array(plain))

  // Coerenza: la chiave decifrata deve generare la pubkey attesa.
  const derived = getPublicKey(hexToBytes(privkeyHex))
  if (derived !== match.pubkey) throw new Error('Chiave decifrata incoerente')

  return { pubkey: match.pubkey, privkeyHex, loginMethod: blob.loginMethod }
}
