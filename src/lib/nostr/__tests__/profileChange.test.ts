import { describe, it, expect } from 'vitest'
import { rilevaCambioIdentita, descriviCambio } from '../profileChange'

// F-19 (seconda meta') — l'audit la chiama la mitigazione durevole per F-01.
// Nome, avatar e NIP-05 vengono da un kind:0 che un relay puo' sostituire, e
// sono gli unici appigli con cui una persona ne riconosce un'altra. Se cambiano
// senza che nessuno lo dica, la conversazione prosegue con lo stesso
// identificatore e i messaggi restano perfettamente cifrati — verso chi ha preso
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

describe('frase mostrata', () => {
  it.each([
    [['nome'], 'È cambiato il nome.'],
    [['nome', 'foto'], "Sono cambiati il nome e l'immagine del profilo."],
    [['nome', 'foto', 'nip05'], "Sono cambiati il nome, l'immagine del profilo e l'identificatore verificato."],
  ])('%s', (campi, atteso) => {
    const cambi = (campi as string[]).map((campo) => ({ campo, prima: 'a', dopo: 'b' })) as never
    expect(descriviCambio(cambi)).toBe(atteso)
  })

  it('nessun cambio: nessuna frase', () => {
    expect(descriviCambio([])).toBe('')
  })
})
