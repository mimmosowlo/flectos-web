/// <reference lib="webworker" />
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import type { EventTemplate } from 'nostr-tools'
import { getConversationKey, encrypt, decrypt } from 'nostr-tools/nip44'
import { hexToBytes } from '@noble/hashes/utils.js'

let _privkeyBytes: Uint8Array | null = null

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
        if (!_privkeyBytes) throw new Error('Nessuna chiave in memoria')
        self.postMessage({ id, type: 'GET_PUBKEY', result: getPublicKey(_privkeyBytes) })
        break
      }

      // Cifra la NOSTRA privkey con una AES key fornita (derivata dal PRF della
      // passkey nel main thread) e restituisce SOLO il ciphertext. La privkey non
      // lascia mai il worker: rimpiazza EXPORT_NSEC (fix #9 — niente estrazione
      // della master key da JS same-origin via il worker condiviso).
      case 'WRAP_PRIVKEY': {
        if (!_privkeyBytes) throw new Error('Nessuna chiave in memoria')
        const iv = crypto.getRandomValues(new Uint8Array(12))
        const ct = await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv },
          payload.aesKey as CryptoKey,
          new Uint8Array(_privkeyBytes)
        )
        ;(self as unknown as DedicatedWorkerGlobalScope).postMessage(
          { id, type: 'WRAP_PRIVKEY', result: { iv: iv.buffer, ct } },
          [iv.buffer, ct]
        )
        break
      }

      case 'SIGN_EVENT': {
        if (!_privkeyBytes) throw new Error('Nessuna chiave in memoria')
        const signed = finalizeEvent(payload.event as EventTemplate, _privkeyBytes)
        self.postMessage({ id, type: 'SIGN_EVENT', result: signed })
        break
      }

      case 'NIP44_ENCRYPT': {
        if (!_privkeyBytes) throw new Error('Nessuna chiave in memoria')
        const convKey = getConversationKey(_privkeyBytes, payload.recipientPubkey as string)
        const ciphertext = encrypt(payload.content as string, convKey)
        self.postMessage({ id, type: 'NIP44_ENCRYPT', result: ciphertext })
        break
      }

      case 'NIP44_DECRYPT': {
        if (!_privkeyBytes) throw new Error('Nessuna chiave in memoria')
        const convKey = getConversationKey(_privkeyBytes, payload.senderPubkey as string)
        const plaintext = decrypt(payload.ciphertext as string, convKey)
        self.postMessage({ id, type: 'NIP44_DECRYPT', result: plaintext })
        break
      }

      case 'DERIVE_DB_KEY': {
        if (!_privkeyBytes) throw new Error('Nessuna chiave in memoria')
        const baseKey = await crypto.subtle.importKey(
          'raw', new Uint8Array(_privkeyBytes), { name: 'HKDF' }, false, ['deriveKey']
        )
        const derived = await crypto.subtle.deriveKey(
          {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: new TextEncoder().encode('flectos-db-v1'),
            info: new TextEncoder().encode('messages'),
          },
          baseKey,
          { name: 'AES-GCM', length: 256 },
          true,
          ['encrypt', 'decrypt']
        )
        const raw = await crypto.subtle.exportKey('raw', derived)
        ;(self as unknown as DedicatedWorkerGlobalScope).postMessage(
          { id, type: 'DERIVE_DB_KEY', result: raw }, [raw]
        )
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
