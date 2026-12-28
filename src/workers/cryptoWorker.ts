/// <reference lib="webworker" />
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import type { EventTemplate } from 'nostr-tools'
import { getConversationKey, encrypt, decrypt } from 'nostr-tools/nip44'
import { hexToBytes } from '@noble/hashes/utils.js'
import { derivePasskeyKey, wrapWithPasskey, unwrapWithPasskey } from '../lib/crypto/passkeyKey'
import { deriveDbKeyAes, dbKeyEscrowCiphertext } from '../lib/crypto/dbKey'
import { HANDOFF_HKDF_INFO, isValidSessionId } from '../lib/desktop/passkeyHandoff'

let _privkeyBytes: Uint8Array | null = null
let keyGeneration = 0

// I messaggi d'errore destinati all'utente NON si scrivono qui.
//
// Questo file gira in un Web Worker: non può importare `src/i18n` (tirerebbe
// dentro React, zustand e `localStorage`, che nei worker non esiste) e non
// conosce la lingua dell'utente. Quindi manda un CODICE STABILE, e a tradurlo è
// il main thread in `lib/crypto/workerClient.ts`, che la lingua la conosce.
//
// `'Nessuna chiave in memoria'` era una frase italiana che viaggiava fino alla
// schermata d'errore di un utente inglese.
const CODICE_CHIAVE_ASSENTE = 'CRYPTO_NO_KEY'
// Sblocco del blob passkey non riuscito: AES-GCM autentica, quindi un PRF
// sbagliato non produce spazzatura, fallisce. Il codice esiste perché la frase
// la sceglie il main thread, che conosce la lingua.
const CODICE_SBLOCCO_FALLITO = 'CRYPTO_UNWRAP_FAILED'
// La chiave decifrata non è quella dell'identità attesa: il blob è di un'altra
// passkey, o è corrotto. Distinto dal precedente perché la causa è un'altra.
const CODICE_CHIAVE_INCOERENTE = 'CRYPTO_KEY_MISMATCH'

self.onmessage = async (e: MessageEvent) => {
  const { id, type, ...payload } = e.data as { id: string; type: string; [k: string]: unknown }
  try {
    switch (type) {
      case 'STORE_KEY': {
        keyGeneration++
        if (_privkeyBytes) { _privkeyBytes.fill(0) }
        _privkeyBytes = hexToBytes(payload.keyHex as string)
        self.postMessage({ id, type: 'OK' })
        break
      }

      case 'GET_PUBKEY': {
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        self.postMessage({ id, type: 'GET_PUBKEY', result: getPublicKey(_privkeyBytes) })
        break
      }

      // FL-07: sblocca il blob della passkey DENTRO il worker.
      //
      // Prima il main thread decifrava il blob e teneva la nsec in hex — per
      // mostrarla nel percorso "rivela la tua nsec" (legittimo) ma anche per
      // consegnarla qui con STORE_KEY (non legittimo): su ogni sblocco
      // biometrico la chiave privata passava da JS in chiaro, che è esattamente
      // ciò che l'invariante I4 vieta. Qui entra il PRF ed esce solo la conferma:
      // la chiave viene verificata contro la pubkey attesa e resta in memoria.
      case 'UNWRAP_PRIVKEY_PRF': {
        const generation = keyGeneration
        let plain: Uint8Array
        try {
          // FL-10: il salt e' quello DICHIARATO DAL BLOB (assente = versione
          // storica). E' cosi' che un blob vecchio continua ad aprirsi mentre i
          // nuovi usano una derivazione diversa.
          const key = await derivePasskeyKey(
            payload.prfOutput as ArrayBuffer,
            undefined,
            payload.kdfSalt as Uint8Array<ArrayBuffer> | undefined,
          )
          plain = await unwrapWithPasskey(
            key,
            payload.iv as Uint8Array,
            payload.ct as Uint8Array,
          )
        } catch {
          throw new Error(CODICE_SBLOCCO_FALLITO)
        }
        let pubkey: string
        try { pubkey = getPublicKey(plain) } catch { plain.fill(0); throw new Error(CODICE_CHIAVE_INCOERENTE) }
        if (pubkey !== payload.expectedPubkey || generation !== keyGeneration) {
          plain.fill(0)
          throw new Error(CODICE_CHIAVE_INCOERENTE)
        }
        // Migration can wrap ONLY the key just decrypted from this caller's blob.
        // There is no operation wrapping the key already held in the worker.
        let rewrapped: { iv: ArrayBuffer; ct: ArrayBuffer; kdfSalt: Uint8Array } | undefined
        if (payload.migrate === true) {
          const kdfSalt = crypto.getRandomValues(new Uint8Array(32))
          const key = await derivePasskeyKey(payload.prfOutput as ArrayBuffer, undefined, kdfSalt)
          const wrapped = await wrapWithPasskey(key, plain)
          rewrapped = { iv: wrapped.iv.buffer as ArrayBuffer, ct: wrapped.ct, kdfSalt }
        }
        if (generation !== keyGeneration) { plain.fill(0); throw new Error(CODICE_CHIAVE_ASSENTE) }
        if (_privkeyBytes) _privkeyBytes.fill(0)
        _privkeyBytes = plain
        keyGeneration++
        self.postMessage({ id, type: 'UNWRAP_PRIVKEY_PRF', result: { pubkey, rewrapped } })
        break
      }

      case 'SIGN_EVENT': {
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        const signed = finalizeEvent(payload.event as EventTemplate, _privkeyBytes)
        self.postMessage({ id, type: 'SIGN_EVENT', result: signed })
        break
      }

      case 'NIP44_ENCRYPT': {
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        const convKey = getConversationKey(_privkeyBytes, payload.recipientPubkey as string)
        try {
          const ciphertext = encrypt(payload.content as string, convKey)
          self.postMessage({ id, type: 'NIP44_ENCRYPT', result: ciphertext })
        } finally {
          convKey.fill(0)
        }
        break
      }

      case 'NIP44_DECRYPT': {
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        const convKey = getConversationKey(_privkeyBytes, payload.senderPubkey as string)
        try {
          const plaintext = decrypt(payload.ciphertext as string, convKey)
          self.postMessage({ id, type: 'NIP44_DECRYPT', result: plaintext })
        } finally {
          convKey.fill(0)
        }
        break
      }

      case 'DERIVE_DB_KEY': {
        if (payload?.expectedPubkey && (!_privkeyBytes || getPublicKey(_privkeyBytes) !== payload.expectedPubkey)) throw new Error('KEY_IDENTITY_MISMATCH')
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        const generation = keyGeneration
        const key = await deriveDbKeyAes(_privkeyBytes, false)
        if (generation !== keyGeneration) throw new Error(CODICE_CHIAVE_ASSENTE)
        self.postMessage({ id, type: 'DERIVE_DB_KEY', result: key })
        break
      }

      case 'DB_KEY_ESCROW_CT': {
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        const selfPubkey = getPublicKey(_privkeyBytes)
        if (payload.selfPubkey !== selfPubkey) throw new Error(CODICE_CHIAVE_INCOERENTE)
        const generation = keyGeneration
        const ct = await dbKeyEscrowCiphertext(_privkeyBytes, selfPubkey)
        if (generation !== keyGeneration) throw new Error(CODICE_CHIAVE_ASSENTE)
        self.postMessage({ id, type: 'DB_KEY_ESCROW_CT', result: ct })
        break
      }

      case 'ZEROIZE': {
        keyGeneration++
        if (_privkeyBytes) { _privkeyBytes.fill(0); _privkeyBytes = null }
        self.postMessage({ id, type: 'OK' })
        break
      }

      case 'PASSKEY_DESKTOP_HANDOFF': {
        const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.toLowerCase() : ''
        const expectedPubkey = typeof payload.expectedPubkey === 'string' ? payload.expectedPubkey.toLowerCase() : ''
        const desktopPubRaw = payload.desktopPubRaw as Uint8Array | undefined
        if (
          !isValidSessionId(sessionId) ||
          !/^[0-9a-f]{64}$/.test(expectedPubkey) ||
          !(desktopPubRaw instanceof Uint8Array) ||
          desktopPubRaw.length !== 65 ||
          desktopPubRaw[0] !== 0x04
        ) {
          throw new Error(CODICE_CHIAVE_INCOERENTE)
        }
        let plain: Uint8Array
        try {
          const key = await derivePasskeyKey(
            payload.prfOutput as ArrayBuffer,
            undefined,
            payload.kdfSalt as Uint8Array<ArrayBuffer> | undefined,
          )
          plain = await unwrapWithPasskey(
            key,
            payload.iv as Uint8Array,
            payload.ct as Uint8Array,
          )
        } catch {
          throw new Error(CODICE_SBLOCCO_FALLITO)
        }
        try {
          let pubkey: string
          try {
            pubkey = getPublicKey(plain)
          } catch {
            throw new Error(CODICE_CHIAVE_INCOERENTE)
          }
          if (pubkey !== expectedPubkey) {
            throw new Error(CODICE_CHIAVE_INCOERENTE)
          }
          const ephem = await crypto.subtle.generateKey(
            { name: 'ECDH', namedCurve: 'P-256' },
            false,
            ['deriveBits'],
          )
          const desktopKey = await crypto.subtle.importKey(
            'raw',
            new Uint8Array(desktopPubRaw),
            { name: 'ECDH', namedCurve: 'P-256' },
            false,
            [],
          )
          const sharedBits = await crypto.subtle.deriveBits(
            { name: 'ECDH', public: desktopKey },
            ephem.privateKey,
            256,
          )
          const sharedView = new Uint8Array(sharedBits)
          const plainCopy = new Uint8Array(plain)
          try {
            const hkdfBase = await crypto.subtle.importKey(
              'raw',
              sharedView,
              'HKDF',
              false,
              ['deriveKey'],
            )
            const enc = new TextEncoder()
            const wrapKey = await crypto.subtle.deriveKey(
              {
                name: 'HKDF',
                hash: 'SHA-256',
                salt: enc.encode(sessionId),
                info: enc.encode(HANDOFF_HKDF_INFO),
              },
              hkdfBase,
              { name: 'AES-GCM', length: 256 },
              false,
              ['encrypt'],
            )
            const iv = crypto.getRandomValues(new Uint8Array(12))
            const additionalData = enc.encode(`${sessionId}:${expectedPubkey}`)
            const ct = await crypto.subtle.encrypt(
              { name: 'AES-GCM', iv, additionalData },
              wrapKey,
              plainCopy,
            )
            const ephemPub = await crypto.subtle.exportKey('raw', ephem.publicKey)
            self.postMessage({
              id,
              type: 'PASSKEY_DESKTOP_HANDOFF',
              result: { pubkey: expectedPubkey, ephemPub, iv: iv.buffer, ct },
            })
          } finally {
            sharedView.fill(0)
            plainCopy.fill(0)
          }
        } finally {
          plain.fill(0)
        }
        break
      }

      default:
        throw new Error(`Comando sconosciuto: ${type}`)
    }
  } catch (err) {
    self.postMessage({ id, type: 'ERROR', error: String(err) })
  }
}
