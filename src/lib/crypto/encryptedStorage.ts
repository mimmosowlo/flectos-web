import { type StateStorage } from 'zustand/middleware'
import { getDbKey } from './keys'

// StateStorage per zustand/persist che cifra i valori AES-GCM a riposo con la DB key
// (la stessa dei messaggi, derivata nel worker dalla privkey). Usata dagli store che
// contengono metadati sensibili (grafo sociale: blocchi, contatti, nickname, cache
// profili). Vedi audit privacy #11.
//
// Comportamento:
//  - login con chiave locale (nsec/generated/passkey) → DB key disponibile → cifrato;
//  - login NIP-07/NIP-46 → nessuna DB key locale → plaintext, come i messaggi (documentato);
//  - retrocompat: i dati già salvati in chiaro (senza prefisso "enc:") vengono letti
//    invariati e migrati a cifrato al primo write con la chiave disponibile.
//
// La DB key non è pronta all'import (arriva dopo il login): getItem su un blob cifrato
// senza chiave restituisce null (lo store resta vuoto) e viene ri-caricato via
// registerRehydrate/flushDbKeyReady quando la chiave arriva. setItem NON sovrascrive un
// blob cifrato quando la chiave non è pronta (anti-clobber: evita di perdere i dati
// scrivendo uno stato vuoto pre-rehydrate).

const ENC_PREFIX = 'enc:'

function u8ToB64(buf: Uint8Array): string {
  let s = ''
  for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i])
  return btoa(s)
}

function b64ToU8(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

async function encryptValue(plaintext: string, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext))
  const packed = new Uint8Array(12 + ct.byteLength)
  packed.set(iv, 0)
  packed.set(new Uint8Array(ct), 12)
  return ENC_PREFIX + u8ToB64(packed)
}

async function decryptValue(stored: string, key: CryptoKey): Promise<string> {
  const packed = b64ToU8(stored.slice(ENC_PREFIX.length))
  const iv = packed.slice(0, 12)
  const ct = packed.slice(12)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
  return new TextDecoder().decode(pt)
}

export function createEncryptedStorage(): StateStorage {
  return {
    getItem: async (name) => {
      const raw = localStorage.getItem(name)
      if (raw == null) return null
      if (!raw.startsWith(ENC_PREFIX)) return raw // legacy in chiaro: leggibile senza chiave
      const key = getDbKey()
      if (!key) return null // cifrato ma chiave non pronta → store vuoto finché rehydrate
      try {
        return await decryptValue(raw, key)
      } catch {
        return null // record di un'altra identità / chiave errata: non leggibile
      }
    },
    setItem: async (name, value) => {
      const key = getDbKey()
      if (key) {
        localStorage.setItem(name, await encryptValue(value, key))
        return
      }
      // Nessuna chiave: NON sovrascrivere un blob cifrato esistente (anti-clobber),
      // altrimenti un write pre-rehydrate (stato vuoto) distruggerebbe i dati.
      const existing = localStorage.getItem(name)
      if (existing && existing.startsWith(ENC_PREFIX)) return
      localStorage.setItem(name, value) // NIP-07/46 o pre-login: plaintext, come i messaggi
    },
    removeItem: (name) => {
      localStorage.removeItem(name)
    },
  }
}
