// I permessi NIP-46 si dichiarano UNA volta sola, al connect. Un kind che manca
// non produce un errore di permesso comprensibile: produce una firma rifiutata a
// meta' di un'operazione, e per l'utente e' "una funzione che non va".
// Mancavano dodici kind su diciotto, e ognuno era una funzione muta per chi
// entra col bunker — profilo, blocchi, rubrica, Drive, backup, gruppi, e tutte
// le chiamate.
//
// Il test non prova a indovinare i kind leggendo il sorgente: si e' provato, e
// pescava i numeri dentro i commenti. Qui la tabella e' dichiarata a mano in
// remoteSigner.ts, e questo test verifica che sia coerente e che i kind
// FIRMATI col la chiave dell'utente ci siano davvero tutti.

import { describe, it, expect } from 'vitest'
import { NIP46_PERMS, NIP46_KIND_FIRMATI } from '../remoteSigner'
import {
  KIND_CALL_OFFER, KIND_CALL_ANSWER, KIND_CALL_CANDIDATE,
  KIND_CALL_HANGUP, KIND_CALL_REJECT, KIND_CALL_RENEGOTIATE,
} from '../../calls/nipAC'
import { EPHEMERAL_WRAP_KIND } from '../../calls/ephemeralWrap'

const dichiarati = new Set(NIP46_KIND_FIRMATI.map(([k]) => k))

describe('permessi NIP-46', () => {
  it('la cifratura NIP-44 e\' richiesta', () => {
    // Senza questi due il client non apre nemmeno un messaggio.
    expect(NIP46_PERMS).toContain('nip44_encrypt')
    expect(NIP46_PERMS).toContain('nip44_decrypt')
  })

  it('non chiede una delega in bianco', () => {
    // `sign_event` senza kind farebbe approvare QUALUNQUE evento, compresi
    // quelli che spostano fondi o ruotano chiavi.
    expect(NIP46_PERMS).not.toContain('sign_event')
    const forma = /^(nip44_encrypt|nip44_decrypt|sign_event:\d+)$/
    expect(NIP46_PERMS.filter((p) => !forma.test(p))).toEqual([])
  })

  it('l\'elenco dei permessi rispecchia la tabella', () => {
    const daTabella = NIP46_KIND_FIRMATI.map(([k]) => `sign_event:${k}`)
    expect(NIP46_PERMS.filter((p) => p.startsWith('sign_event:'))).toEqual(daTabella)
  })

  it('ogni voce ha una descrizione e nessun kind e\' ripetuto', () => {
    for (const [k, descrizione] of NIP46_KIND_FIRMATI) {
      expect(Number.isInteger(k), `kind non intero: ${k}`).toBe(true)
      expect(descrizione.length, `kind ${k} senza descrizione`).toBeGreaterThan(3)
    }
    expect(dichiarati.size).toBe(NIP46_KIND_FIRMATI.length)
  })

  it('copre TUTTI i kind di segnalazione delle chiamate', () => {
    // Erano il buco piu' grosso: `signInner` firma il segnale interno con la
    // chiave dell'utente, quindi con un bunker senza questi permessi non parte
    // ne' arriva una sola chiamata.
    for (const k of [
      KIND_CALL_OFFER, KIND_CALL_ANSWER, KIND_CALL_CANDIDATE,
      KIND_CALL_HANGUP, KIND_CALL_REJECT, KIND_CALL_RENEGOTIATE,
    ]) {
      expect(dichiarati.has(k), `kind chiamata ${k} non dichiarato`).toBe(true)
    }
  })

  it('NON chiede permessi per cio\' che firma una chiave effimera', () => {
    // Il gift wrap NIP-59 e l'involucro delle chiamate sono firmati con una
    // chiave monouso generata al momento: chiedere il permesso per loro
    // significherebbe chiedere piu' del necessario, ed e' proprio la posture
    // che questo elenco esiste per mantenere.
    expect(dichiarati.has(1059)).toBe(false)
    expect(dichiarati.has(EPHEMERAL_WRAP_KIND)).toBe(false)
  })

  it('NON chiede permessi per i rumor, che non sono firmati', () => {
    // 14 testo, 15 file, 7 reazione, 5 cancellazione: vivono dentro il seal e
    // non portano firma propria.
    for (const k of [14, 15, 7, 5]) expect(dichiarati.has(k)).toBe(false)
  })
})
