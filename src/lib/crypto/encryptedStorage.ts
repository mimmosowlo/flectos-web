import { type StateStorage } from 'zustand/middleware'
import { getDbKey } from './keys'
import { useAuthStore } from '../../store/authStore'
import { atRestWriteMode, deferWrite } from '../db/atRestPolicy'
import { useAtRestStore } from '../../store/atRestStore'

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

// Namespace la chiave di storage per identità (#14). Senza, tutti gli account
// scrivono sullo stesso nome: il login di un secondo account (che decifra a vuoto
// i blob del primo → store vuoto → write) sovrascriverebbe i dati del primo.
// Pre-login (nessuna pubkey) resta il nome "legacy", migrato al primo accesso.
function scopedName(name: string): string {
  const pk = useAuthStore.getState().publicKey
  return pk ? `${name}::${pk}` : name
}

/**
 * C'è un blob CIFRATO che non siamo ancora in grado di leggere?
 *
 * `getItem` restituisce null in due casi che per zustand sono indistinguibili
 * (entrambi «reidratazione riuscita, nessun errore»): non c'è nulla da leggere,
 * oppure c'è un blob `enc:` e la DB key non è ancora arrivata. Gli store che
 * devono fallire CHIUSO finché non hanno letto davvero i propri dati (F-41)
 * devono distinguerli, e solo lo storage può farlo.
 *
 * Un blob cifrato con la chiave PRESENTE non conta come illeggibile: se il
 * decrypt fallisce è il record di un'altra identità, e lì la risposta giusta è
 * «store vuoto», non «fail-closed per sempre».
 */
export function hasUnreadableBlob(name: string): boolean {
  if (getDbKey()) return false
  const scoped = scopedName(name)
  // Stessa risoluzione di getItem, legacy incluso: altrimenti il blob si
  // "nasconde" dietro al nome sbagliato e il fail-closed non scatta.
  let raw = localStorage.getItem(scoped)
  if (raw == null && scoped !== name) raw = localStorage.getItem(name)
  return raw != null && raw.startsWith(ENC_PREFIX)
}

export function createEncryptedStorage(): StateStorage {
  return {
    getItem: async (name) => {
      const scoped = scopedName(name)
      // Preferisci la chiave namespacizzata; in mancanza migra dal blob legacy
      // (scritto prima del namespacing). Se il legacy è di un'altra identità il
      // decrypt fallirà comunque → null, nessuna migrazione errata.
      let raw = localStorage.getItem(scoped)
      if (raw == null && scoped !== name) raw = localStorage.getItem(name)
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
      const scoped = scopedName(name)
      const key = getDbKey()
      if (key) {
        localStorage.setItem(scoped, await encryptValue(value, key))
        return
      }
      // Nessuna chiave: NON sovrascrivere un blob cifrato esistente (anti-clobber),
      // altrimenti un write pre-rehydrate (stato vuoto) distruggerebbe i dati.
      const existing = localStorage.getItem(scoped)

      // FL-06 (audit 2026-09-21): senza chiave e senza consenso esplicito al chiaro
      // la scrittura si RINVIA. Prima finiva in chiaro in localStorage mentre
      // l'impostazione diceva "cifratura attiva": qui ci passano block list,
      // contatti, soprannomi, profilo, override TURN e lo stato anti-rollback.
      if (!(existing && existing.startsWith(ENC_PREFIX)) &&
          atRestWriteMode({
            hasKey: false,
            atRestRequested: useAtRestStore.getState().richiesta,
            plaintextOptIn: useAtRestStore.getState().plaintextOptIn,
          }) === 'defer') {
        deferWrite(async () => {
          const k = getDbKey()
          if (k) {
            localStorage.setItem(scoped, await encryptValue(value, k))
            return
          }
          // L'utente ha acconsentito al chiaro mentre eravamo in coda: la scrittura
          // si fa come prima del fix, con lo stesso anti-clobber.
          const now = localStorage.getItem(scoped)
          if (now && now.startsWith(ENC_PREFIX)) return
          localStorage.setItem(scoped, value)
        })
        return
      }

      if (existing && existing.startsWith(ENC_PREFIX)) return
      localStorage.setItem(scoped, value) // NIP-07/46 o pre-login: plaintext, come i messaggi
    },
    removeItem: (name) => {
      localStorage.removeItem(scopedName(name))
    },
  }
}
