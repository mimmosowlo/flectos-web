// FL-23: il cablaggio del contesto — store, ricezione, invio, render.
//
// La funzione pura è provata in `lib/chat/__tests__/contestoReazione.test.ts`. Qui
// si prova la parte che quella non può coprire:
//  - lo STORE conserva il contesto e lo restituisce (behaviorale, con lo store vero);
//  - i sei punti che lo passano o lo usano sono cablati, e ognuno con il contesto
//    giusto (sorgente: i due percorsi di ricezione, i due invii locali, i due render).
//
// Il test behaviorale sullo store **fallisce sul codice pre-fix**: `setReaction`
// accettava quattro argomenti e non registrava nessun contesto, quindi la reazione
// iniettata da un'altra conversazione risultava applicabile.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { useReactionStore } from '../../../store/reactionStore'
import { contestoDm, contestoGruppo, reazioniNelContesto } from '../contestoReazione'

const PEER = 'b'.repeat(64)
const INTRUSO = 'c'.repeat(64)

beforeEach(() => {
  useReactionStore.getState().reset()
})

describe('lo store conserva il contesto (behaviorale)', () => {
  it('la reazione di un intruso su un id di un\'altra conversazione NON si applica qui', () => {
    const target = 'f'.repeat(64)
    // Il peer reagisce nella NOSTRA conversazione.
    useReactionStore.getState().setReaction(target, PEER, '👍', 10, contestoDm(PEER))
    // L'intruso conosce l'id (gli è arrivato in una risposta o in un inoltro) e
    // reagisce dalla sua conversazione.
    useReactionStore.getState().setReaction(target, INTRUSO, '🔥', 11, contestoDm(INTRUSO))

    const visibili = reazioniNelContesto(useReactionStore.getState().byRumor[target], contestoDm(PEER))
    expect(Object.keys(visibili ?? {})).toEqual([PEER])
    // Il contesto dell'intruso esiste, ma è un ALTRO: non si vede da qui.
    expect(reazioniNelContesto(useReactionStore.getState().byRumor[target], contestoDm(INTRUSO))?.[INTRUSO].emoji).toBe('🔥')
  })

  it('lo stesso autore e lo stesso id in DUE gruppi: due voci distinte, una per gruppo', () => {
    // Con il contesto dentro la chiave, le due non si sovrascrivono: è il caso
    // che il modello "ultima reazione per autore" perdeva.
    const target = 'e'.repeat(64)
    useReactionStore.getState().setReaction(target, PEER, '👍', 1, contestoGruppo('g1'))
    useReactionStore.getState().setReaction(target, PEER, '👎', 2, contestoGruppo('g2'))
    expect(reazioniNelContesto(useReactionStore.getState().byRumor[target], contestoGruppo('g1'))?.[PEER].emoji).toBe('👍')
    expect(reazioniNelContesto(useReactionStore.getState().byRumor[target], contestoGruppo('g2'))?.[PEER].emoji).toBe('👎')
  })

  it('"togli la mia reazione" la toglie da tutti i contesti di quel messaggio', () => {
    const target = '1'.repeat(64)
    useReactionStore.getState().setReaction(target, PEER, '👍', 1, contestoGruppo('g1'))
    useReactionStore.getState().setReaction(target, PEER, '👍', 1, contestoDm(PEER))
    useReactionStore.getState().removeReaction(target, PEER)
    expect(useReactionStore.getState().byRumor[target]).toBeUndefined()
  })

  it('l\'ordinamento per created_at non cambia', () => {
    const target = 'd'.repeat(64)
    useReactionStore.getState().setReaction(target, PEER, '❤️', 20, contestoDm(PEER))
    useReactionStore.getState().setReaction(target, PEER, '👍', 10, contestoDm(PEER))
    expect(reazioniNelContesto(useReactionStore.getState().byRumor[target], contestoDm(PEER))?.[PEER].emoji).toBe('❤️')
  })
})

describe('il contesto è passato in tutti e sei i punti (sorgente)', () => {
  const leggi = (p: string) => readFileSync(p, 'utf8')

  it('ricezione: i due percorsi di ChatLayout', () => {
    const src = leggi('src/components/chat/ChatLayout.tsx')
    expect(src).toContain('contestoDiReazione(groupId, senderPubkey, publicKey, recipientPubkey)')
    expect(src).toContain('contestoGruppo(groupId))')
    // Il percorso del rumor kind:7 deve passare il contesto, non solo l'id.
    const set = [...src.matchAll(/setReaction\(/g)].length
    const conContesto = [...src.matchAll(/setReaction\([\s\S]{0,200}?contesto/g)].length
    expect(conContesto).toBe(set)
  })

  it('invio locale: DM con l\'altra persona, gruppo col gruppo', () => {
    expect(leggi('src/components/chat/ChatWindow.tsx')).toContain('contestoDm(contactPubkey)')
    const gruppo = leggi('src/components/chat/GroupChatWindow.tsx')
    expect(gruppo).toContain('contestoGruppo(groupId)')
    // Due invii locali (piccolo gruppo e gruppo normale): entrambi col contesto.
    expect([...gruppo.matchAll(/setReaction\([\s\S]{0,200}?contestoGruppo\(groupId\)/g)].length).toBe(2)
  })

  it('render: entrambe le finestre filtrano sul PROPRIO contesto', () => {
    expect(leggi('src/components/chat/ChatWindow.tsx')).toMatch(/reazioniNelContesto\([\s\S]{0,120}contestoDm\(contactPubkey\)/)
    expect(leggi('src/components/chat/GroupChatWindow.tsx')).toMatch(/reazioniNelContesto\([\s\S]{0,120}contestoGruppo\(groupId\)/)
  })

  it('nessuna lettura diretta di `byRumor` senza filtro nei due render', () => {
    // `reactionsByRumor[x]` passato nudo a `emojiMap` è il difetto di FL-23.
    for (const f of ['src/components/chat/ChatWindow.tsx', 'src/components/chat/GroupChatWindow.tsx']) {
      const src = leggi(f)
      expect(src).not.toMatch(/emojiMap\(reactionsByRumor\[[^\]]*\]\)/)
    }
  })
})
