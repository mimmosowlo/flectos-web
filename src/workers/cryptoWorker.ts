/// <reference lib="webworker" />
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import type { EventTemplate } from 'nostr-tools'
import { getConversationKey, encrypt, decrypt } from 'nostr-tools/nip44'
import { hexToBytes } from '@noble/hashes/utils.js'
import { derivePasskeyKey, wrapWithPasskey, unwrapWithPasskey } from '../lib/crypto/passkeyKey'
import { deriveDbKeyAes, dbKeyEscrowCiphertext } from '../lib/crypto/dbKey'

let _privkeyBytes: Uint8Array | null = null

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

      // Cifra la NOSTRA privkey con una AES key fornita (derivata dal PRF della
      // passkey nel main thread) e restituisce SOLO il ciphertext. La privkey non
      // lascia mai il worker: rimpiazza EXPORT_NSEC (fix #9, niente estrazione
      // della master key da JS same-origin via il worker condiviso).
      case 'WRAP_PRIVKEY_PRF': {
        // FL-07: la chiave si deriva QUI dal PRF, non arriva dal chiamante. Prima
        // `payload.aesKey` permetteva a qualunque script della stessa origin di
        // fornire una chiave propria e ricevere l'nsec avvolto sotto di essa.
        // Ora serve il segreto della passkey, cioe' un'asserzione WebAuthn.
        //
        // FL-10: `kdfSalt` e' il salt del blob da scrivere (assente = versione
        // storica). Serve al ri-avvolgimento: un blob vecchio si riapre con il
        // suo salt e si riscrive con uno nuovo.
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        const key = await derivePasskeyKey(
          payload.prfOutput as ArrayBuffer,
          undefined,
          payload.kdfSalt as Uint8Array<ArrayBuffer> | undefined,
        )
        const { iv, ct } = await wrapWithPasskey(key, new Uint8Array(_privkeyBytes))
        ;(self as unknown as DedicatedWorkerGlobalScope).postMessage(
          { id, type: 'WRAP_PRIVKEY_PRF', result: { iv: iv.buffer, ct } },
          [iv.buffer as ArrayBuffer, ct]
        )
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
        // La coerenza si verifica QUI: è l'ultimo punto in cui la chiave è
        // visibile senza essere già stata consegnata a JS.
        if (getPublicKey(plain) !== (payload.expectedPubkey as string)) {
          plain.fill(0)
          throw new Error(CODICE_CHIAVE_INCOERENTE)
        }
        if (_privkeyBytes) { _privkeyBytes.fill(0) }
        _privkeyBytes = plain
        self.postMessage({ id, type: 'UNWRAP_PRIVKEY_PRF', result: { pubkey: payload.expectedPubkey } })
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
        const ciphertext = encrypt(payload.content as string, convKey)
        self.postMessage({ id, type: 'NIP44_ENCRYPT', result: ciphertext })
        break
      }

      case 'NIP44_DECRYPT': {
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        const convKey = getConversationKey(_privkeyBytes, payload.senderPubkey as string)
        const plaintext = decrypt(payload.ciphertext as string, convKey)
        self.postMessage({ id, type: 'NIP44_DECRYPT', result: plaintext })
        break
      }

      case 'DERIVE_DB_KEY': {
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        // Estraibile di proposito: il main thread la importa per cifrare manifest
        // e chunk, che vivono lì. La copia NON estraibile, quella che non esce
        // mai da qui, è quella dell'escrow (caso sotto). Vedi `dbKey.ts`.
        const derived = await deriveDbKeyAes(_privkeyBytes, true)
        const raw = await crypto.subtle.exportKey('raw', derived)
        ;(self as unknown as DedicatedWorkerGlobalScope).postMessage(
          { id, type: 'DERIVE_DB_KEY', result: raw }, [raw]
        )
        break
      }

      // FL-07: il ciphertext di escrow della DB-key, costruito QUI. Prima lo
      // faceva il main thread, e per farlo il client del worker gli consegnava i
      // 32 byte grezzi della chiave: una copia della chiave del Drive in JS che
      // serviva solo a pubblicare un blob PUBBLICO. Ora esce solo il ciphertext,
      // e il valore grezzo non lascia il worker.
      case 'DB_KEY_ESCROW_CT': {
        if (!_privkeyBytes) throw new Error(CODICE_CHIAVE_ASSENTE)
        const ct = await dbKeyEscrowCiphertext(_privkeyBytes, payload.selfPubkey as string)
        self.postMessage({ id, type: 'DB_KEY_ESCROW_CT', result: ct })
        break
      }

      case 'ZEROIZE': {
        if (_privkeyBytes) { _privkeyBytes.fill(0); _privkeyBytes = null }
        self.postMessage({ id, type: 'OK' })
        break
      }

      default:
        throw new Error(`Comando sconosciuto: ${type}`)
    }
  } catch (err) {
    self.postMessage({ id, type: 'ERROR', error: String(err) })
  }
}
