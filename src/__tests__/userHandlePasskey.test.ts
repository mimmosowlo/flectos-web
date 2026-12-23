// FL-56 (audit 2026-09-21, claude web-I05): lo userHandle WebAuthn è la pubkey
// Nostr grezza.
//
// La voce non chiede una correzione: chiede una DECISIONE, perché la cosa
// "più pulita" (un handle opaco, casuale, che non dice niente di te) qui non si
// può fare. All'enroll passiamo `user.id = hexToBytes(pubkey)`, quindi la pubkey
// finisce nel portachiavi di piattaforma (iCloud Keychain, Google Password
// Manager) accanto alla credenziale, e sincronizza con essa.
//
// Perché resta così: non c'è un server. Allo sblocco discoverable — device
// nuovo, nessuna passkey locale, nessun blob locale — l'unico dato che nomina
// l'identità è l'userHandle: la pubkey che sta lì dentro serve a scaricare il
// blob NIP-78 giusto dai relay. Un handle opaco e casuale romperebbe quel
// percorso, e per renderlo opaco servirebbe un registro nostro che tenga la
// mappa handle→pubkey: un posto in più che sa chi sei, cioè il contrario dello
// scopo. (Il blob cifrato sui relay è inerte senza il PRF, quindi la pubkey in
// chiaro nell'handle non aggiunge nulla a ciò che i relay già vedono.)
//
// La proprietà è quindi una COPPIA da tenere insieme — "l'handle è la pubkey" e
// "l'identità a sessione fredda si legge dall'handle" — e si controlla sul
// sorgente, come fanno `blobPasskeyVersionato.test.ts` e
// `confinePrivkeyPasskey.test.ts`. Pre-fix fallisce: la decisione non era
// scritta da nessuna parte, e la prossima persona che passa la scambierebbe per
// una svista.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const PASSKEY = 'src/lib/auth/passkey.ts'
const src = readFileSync(PASSKEY, 'utf8')
const righe = src.split('\n')

const iBlocco = righe.findIndex((r) => r.includes('user: {'))
const iFine = righe.findIndex((r, i) => i > iBlocco && r.includes('pubKeyCredParams'))

/** Il blocco `user: { ... }` del `credentials.create()`: dove si sceglie l'handle. */
const blocco = iBlocco >= 0 && iFine > iBlocco ? righe.slice(iBlocco, iFine).join('\n') : ''

/** Le trenta righe che precedono il blocco: dove la decisione deve essere scritta. */
const commento = iBlocco >= 0 ? righe.slice(Math.max(0, iBlocco - 30), iBlocco).join('\n') : ''

describe('userHandle della passkey (FL-56)', () => {
  it('il punto in cui si sceglie l\'handle esiste e si trova', () => {
    // Anti-vacuità: se il blocco non si estraesse, i test sotto passerebbero
    // senza aver guardato niente.
    expect(iBlocco, 'non trovo `user: {` in enrollPasskey').toBeGreaterThan(0)
    expect(iFine, 'non trovo la fine del blocco `user:` (manca pubKeyCredParams?)').toBeGreaterThan(iBlocco)
    expect(blocco).toContain('id:')
    expect(commento.length).toBeGreaterThan(200)
  })

  it('lo userHandle è la pubkey grezza, byte per byte', () => {
    // Non è un dettaglio implementativo che si può cambiare da solo: è
    // LOAD-BEARING (vedi i test sotto), e questo test lo fissa.
    expect(blocco).toContain('id: new Uint8Array(hexToBytes(pubkey))')
  })

  it('l\'handle non è un identificatore opaco generato a caso', () => {
    // Il "fix" che sembra più pulito: un handle casuale. Qui non si può fare
    // senza un registro handle→identità, che non esiste. Se qualcuno lo
    // introducesse di nascosto, lo sblocco cross-device smetterebbe di
    // funzionare — e solo su un device nuovo, che è il caso che nessuno prova in
    // locale.
    expect(blocco).not.toMatch(/randomUUID|randomBytes|getRandomValues|Date\.now/)
  })

  it('l\'identità a sessione fredda si ricava dall\'userHandle', () => {
    // Questo è il legame che rende la scelta obbligata. Se sparisse, l'handle
    // potrebbe diventare qualsiasi cosa; se restasse e l'handle cambiasse
    // formato, si romperebbe in silenzio sul device nuovo.
    expect(src).toMatch(/const pubkey = got\.userHandle \?\?/)
    // L'handle esce dalla get() come hex dei byte grezzi: la stessa
    // rappresentazione della pubkey. In base64url il confronto non tornerebbe.
    expect(src).toContain('const userHandle = uh ? bytesToHex(new Uint8Array(uh)) : undefined')
  })

  it('la decisione è scritta dove si sceglie l\'handle', () => {
    expect(commento, 'manca il riferimento a FL-56 accanto a `user.id`').toContain('FL-56')
    expect(
      commento,
      'il commento non dice PERCHÉ l\'handle deve restare la pubkey (l\'assenza di un server)'
    ).toMatch(/server/)
    expect(
      commento,
      'il commento non nomina il costo dichiarato: la pubkey nel portachiavi di piattaforma'
    ).toMatch(/portachiavi|Keychain|Password Manager/)
  })

  it('anche il punto che ne dipende rimanda alla decisione', () => {
    // La riga che ricava l'identità è il consumatore della scelta: chi la legge
    // deve trovare il motivo lì, non doverlo cercare altrove.
    const i = src.indexOf('const pubkey = got.userHandle ??')
    const contesto = src.slice(Math.max(0, i - 400), i)
    expect(contesto).toContain('FL-56')
  })
})
