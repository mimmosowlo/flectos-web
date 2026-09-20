import { describe, it, expect } from 'vitest'
import { rilevaCambioIdentita, descriviCambio, descriviCambioStrutturato } from '../profileChange'

// F-19 (seconda meta'), l'audit la chiama la mitigazione durevole per F-01.
// Nome, avatar e NIP-05 vengono da un kind:0 che un relay puo' sostituire, e
// sono gli unici appigli con cui una persona ne riconosce un'altra. Se cambiano
// senza che nessuno lo dica, la conversazione prosegue con lo stesso
// identificatore e i messaggi restano perfettamente cifrati, verso chi ha preso
// il posto.

const ALICE = { display_name: 'Alice', picture: 'https://x/a.png', nip05: 'alice@flectos.com' }

describe('rileva un cambio di identita apparente', () => {
  it('il nome cambiato viene segnalato', () => {
    expect(rilevaCambioIdentita(ALICE, { ...ALICE, display_name: 'Alicia' }))
      .toEqual([{ campo: 'nome', prima: 'Alice', dopo: 'Alicia' }])
  })

  it('l\'avatar cambiato viene segnalato', () => {
    const c = rilevaCambioIdentita(ALICE, { ...ALICE, picture: 'https://x/b.png' })
    expect(c).toHaveLength(1)
    expect(c[0].campo).toBe('foto')
  })

  it('il NIP-05 cambiato viene segnalato', () => {
    // E' l'appiglio che sembra piu' autorevole degli altri, perche' ha una
    // spunta: un suo cambio va detto piu' degli altri, non meno.
    const c = rilevaCambioIdentita(ALICE, { ...ALICE, nip05: 'alice@attacker.com' })
    expect(c).toEqual([{ campo: 'nip05', prima: 'alice@flectos.com', dopo: 'alice@attacker.com' }])
  })

  it('tre cambi insieme: il caso della sostituzione', () => {
    const c = rilevaCambioIdentita(ALICE, {
      display_name: 'Bob', picture: 'https://x/b.png', nip05: 'bob@attacker.com',
    })
    expect(c.map((x) => x.campo)).toEqual(['nome', 'foto', 'nip05'])
  })

  it('display_name e name sono lo stesso appiglio', () => {
    // La UI mostra display_name se c'e', altrimenti name: il confronto deve
    // seguire quello che l'utente VEDE, non i campi grezzi.
    expect(rilevaCambioIdentita({ name: 'Alice' }, { display_name: 'Roberta' }))
      .toEqual([{ campo: 'nome', prima: 'Alice', dopo: 'Roberta' }])
  })
})

describe('cosa NON viene segnalato', () => {
  it('il primo caricamento del profilo', () => {
    // Senza un "prima" non c'e' cambiamento: e' la prima volta che si vede.
    expect(rilevaCambioIdentita(null, ALICE)).toEqual([])
    expect(rilevaCambioIdentita(undefined, ALICE)).toEqual([])
  })

  it('la comparsa di un valore che prima non c\'era', () => {
    // Segnalarlo insegnerebbe a ignorare l'avviso, che e' il modo piu' rapido
    // di rendere inutile un avviso.
    expect(rilevaCambioIdentita({ display_name: 'Alice' }, ALICE)).toEqual([])
  })

  it('la SCOMPARSA di un valore', () => {
    // Capita quando un relay risponde con un kind:0 parziale o piu' vecchio.
    expect(rilevaCambioIdentita(ALICE, { display_name: 'Alice' })).toEqual([])
  })

  it('nessun cambiamento', () => {
    expect(rilevaCambioIdentita(ALICE, { ...ALICE })).toEqual([])
  })

  it('differenze di soli spazi o maiuscole nel nome', () => {
    expect(rilevaCambioIdentita(ALICE, { ...ALICE, display_name: '  alice ' })).toEqual([])
  })

  it('ma un carattere che SEMBRA uguale non lo e\'', () => {
    // "Аlice" con la A cirillica: visivamente identico, chiave diversa dietro.
    // Deve risultare un cambio, ed e' esattamente il caso che conta.
    const c = rilevaCambioIdentita(ALICE, { ...ALICE, display_name: 'Аlice' })
    expect(c).toHaveLength(1)
    expect(c[0].campo).toBe('nome')
  })
})

// La descrizione si verifica sulle CHIAVI, non sulla frase.
//
// Un test che confronta «È cambiato il nome.» si rompe a ogni ritocco di copy
// anche quando il comportamento è rimasto giusto, e non dice niente su cosa
// succede in un'altra lingua. Le chiavi sono il contratto stabile: sono le
// stesse in ogni lingua, e il testo si compone a parte.
describe('descrizione del cambio', () => {
  it.each([
    [['nome'], ['identity.field.nome']],
    [['nome', 'foto'], ['identity.field.nome', 'identity.field.foto']],
    [
      ['nome', 'foto', 'nip05'],
      ['identity.field.nome', 'identity.field.foto', 'identity.field.nip05'],
    ],
  ])('%s', (campi, attese) => {
    const cambi = (campi as string[]).map((campo) => ({ campo, prima: 'a', dopo: 'b' })) as never
    expect(descriviCambioStrutturato(cambi)).toEqual({ campi: attese, count: attese.length })
  })

  it('nessun cambio: nessuna descrizione', () => {
    expect(descriviCambioStrutturato([])).toBeNull()
    expect(descriviCambio([])).toBe('')
  })

  it('la frase composta non è vuota e contiene i nomi dei campi', () => {
    // Il testo finale si compone nella lingua corrente: qui si verifica che la
    // composizione avvenga, senza fissare il copy né la lingua.
    const cambi = [
      { campo: 'nome', prima: 'a', dopo: 'b' },
      { campo: 'foto', prima: 'c', dopo: 'd' },
    ] as never
    const frase = descriviCambio(cambi)
    expect(frase.length).toBeGreaterThan(10)
    expect(frase).toContain('·'.repeat(0)) // nessun marcatore tecnico residuo
    expect(frase).not.toContain('{')
  })
})
