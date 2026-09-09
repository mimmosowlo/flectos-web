// Vettori UFFICIALI NIP-44 v2, eseguiti contro la crittografia che Flectos usa
// davvero (`nostr-tools/nip44`, la stessa importata da cryptoWorker.ts).
//
// Perche' esistono: il progetto non aveva NESSUN vettore di crittografia. Tutta
// la fiducia stava in "la libreria e' quella giusta" — ma la libreria si
// aggiorna, e un cambio di implementazione che alterasse anche un solo byte
// renderebbe illeggibile ogni messaggio gia' sul disco degli utenti, in
// silenzio e senza che un test se ne accorga. I vettori sono l'ancora: legano
// il comportamento a un valore atteso invece che a una versione.
//
// Fonte: https://github.com/paulmillr/nip44 (nip44.vectors.json), il set
// referenziato dal NIP stesso. Copiato in fixtures/ apposta: scaricarlo a
// runtime renderebbe la suite dipendente dalla rete e dal repo altrui.

import { describe, it, expect } from 'vitest'
import { encrypt, decrypt, getConversationKey, v2 } from 'nostr-tools/nip44'
import { getPublicKey } from 'nostr-tools'
import { hexToBytes, bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import vectors from './fixtures/nip44.v2.vectors.json'

const V = vectors.v2

describe('NIP-44 v2 — conversation key (35 vettori)', () => {
  it.each(V.valid.get_conversation_key.map((v, i) => [i, v] as const))(
    'vettore %i', (_i, v) => {
      expect(bytesToHex(getConversationKey(hexToBytes(v.sec1), v.pub2))).toBe(v.conversation_key)
    })

  // La chiave e' un ECDH: deve venire uguale calcolata dai due lati.
  it('e\' simmetrica fra i due interlocutori', () => {
    for (const v of V.valid.encrypt_decrypt) {
      const a = getConversationKey(hexToBytes(v.sec1), getPublicKey(hexToBytes(v.sec2)))
      const b = getConversationKey(hexToBytes(v.sec2), getPublicKey(hexToBytes(v.sec1)))
      expect(bytesToHex(a)).toBe(bytesToHex(b))
      expect(bytesToHex(a)).toBe(v.conversation_key)
    }
  })
})

describe('NIP-44 v2 — padding (24 vettori)', () => {
  it.each(V.valid.calc_padded_len.map(([len, padded]) => [len, padded]))(
    '%i byte → %i', (len, padded) => {
      expect(v2.utils.calcPaddedLen(len)).toBe(padded)
    })
})

describe('NIP-44 v2 — cifratura e decifratura (10 vettori)', () => {
  it.each(V.valid.encrypt_decrypt.map((v, i) => [i, v] as const))(
    'vettore %i', (_i, v) => {
      const ck = hexToBytes(v.conversation_key)
      // Con il nonce del vettore il payload e' deterministico: byte per byte.
      expect(encrypt(v.plaintext, ck, hexToBytes(v.nonce))).toBe(v.payload)
      expect(decrypt(v.payload, ck)).toBe(v.plaintext)
    })
})

describe('NIP-44 v2 — messaggi lunghi (3 vettori)', () => {
  it.each(V.valid.encrypt_decrypt_long_msg.map((v, i) => [i, v] as const))(
    'vettore %i', (_i, v) => {
      const plaintext = v.pattern.repeat(v.repeat)
      expect(bytesToHex(sha256(new TextEncoder().encode(plaintext)))).toBe(v.plaintext_sha256)
      const payload = encrypt(plaintext, hexToBytes(v.conversation_key), hexToBytes(v.nonce))
      expect(bytesToHex(sha256(new TextEncoder().encode(payload)))).toBe(v.payload_sha256)
      expect(decrypt(payload, hexToBytes(v.conversation_key))).toBe(plaintext)
    })
})

// I casi negativi contano quanto quelli positivi: una decifratura che accetta
// un payload manomesso e' peggio di una che non decifra affatto.
describe('NIP-44 v2 — rifiuti', () => {
  it.each(V.invalid.get_conversation_key.map((v, i) => [i, v.note, v] as const))(
    'chiave non valida %i: %s', (_i, _nota, v) => {
      expect(() => getConversationKey(hexToBytes(v.sec1), v.pub2)).toThrow()
    })

  it('il plaintext vuoto e\' rifiutato', () => {
    expect(() => encrypt('', hexToBytes(V.valid.encrypt_decrypt[0].conversation_key))).toThrow()
  })

  it.each(V.invalid.decrypt.map((v, i) => [i, v.note, v] as const))(
    'payload rifiutato %i: %s', (_i, _nota, v) => {
      expect(() => decrypt(v.payload, hexToBytes(v.conversation_key))).toThrow()
    })
})

// Il fixture elenca 65536, 100000 e 10000000 fra le lunghezze NON valide, e
// per la versione del NIP a cui risale lo erano: il prefisso di lunghezza era
// a 2 byte, quindi 65535 byte era il tetto. NIP-44 v2 ha poi introdotto il
// prefisso ESTESO (6 byte) e il limite e' salito a 2^32-1; nostr-tools lo
// implementa e li accetta. Restano quindi invalidi solo lo 0 (sopra) e il
// superamento di 4 GiB, non provabile in un test.
//
// Il vettore non viene "aggiustato" per farlo passare: viene affermato il
// comportamento corrente, cosi' se un aggiornamento tornasse al limite vecchio
// i messaggi lunghi smetterebbero di funzionare e il test lo direbbe.
describe('NIP-44 v2 — prefisso esteso oltre i 64 KiB', () => {
  const ck = hexToBytes(V.valid.encrypt_decrypt[0].conversation_key)

  it.each([65535, 65536, 100000])('%i byte fanno il giro completo', (n) => {
    const plaintext = 'a'.repeat(n)
    expect(decrypt(encrypt(plaintext, ck), ck)).toBe(plaintext)
  })

  it('il confine dei 64 KiB non cambia il testo restituito', () => {
    // 65535 e 65536 usano prefissi di dimensione diversa: e' li' che un errore
    // off-by-one si manifesterebbe, ed e' l'unico punto in cui i due rami del
    // codice si toccano.
    for (const n of [65535, 65536]) {
      const plaintext = 'x'.repeat(n)
      expect(decrypt(encrypt(plaintext, ck), ck).length).toBe(n)
    }
  })
})

// MAC manomesso: il caso che il report segnalava come non coperto. Non basta
// che i vettori d'errore passino — quelli sono payload gia' pronti; qui il
// payload e' valido e viene guastato di UN bit, che e' la forma reale
// dell'attacco.
describe('NIP-44 v2 — un solo bit alterato viene respinto', () => {
  const v = V.valid.encrypt_decrypt[2]
  const ck = hexToBytes(v.conversation_key)

  it('il payload integro si decifra', () => {
    expect(decrypt(v.payload, ck)).toBe(v.plaintext)
  })

  it.each([
    ['versione', 0],
    ['nonce', 5],
    ['ciphertext', 40],
    ['MAC (in coda)', -3],
  ])('%s alterato → rifiutato', (_dove, offset) => {
    const raw = Uint8Array.from(atob(v.payload), (c) => c.charCodeAt(0))
    const i = offset < 0 ? raw.length + offset : offset
    raw[i] ^= 0x01
    const guasto = btoa(String.fromCharCode(...raw))
    expect(() => decrypt(guasto, ck)).toThrow()
  })
})
