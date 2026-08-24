// L'alias è la parte non ovvia: in chat il messaggio inviato è salvato con l'id
// della copia per sé, ma la consegna che interessa è quella dell'evento diretto al
// destinatario. E la traccia arriva DOPO che l'alias è stato registrato, perché
// dipende dalla risposta dei relay — per questo è un puntatore e non una copia.
import { describe, it, expect, beforeEach } from 'vitest'
import { useDeliveryTraceStore } from '../deliveryTraceStore'

const SELF = 'a'.repeat(64)      // id mostrato in chat
const RECIPIENT = 'b'.repeat(64) // id davvero pubblicato

describe('deliveryTraceStore', () => {
  beforeEach(() => useDeliveryTraceStore.getState().clear())

  it('risolve l\'alias anche se registrato PRIMA della traccia', () => {
    const s = useDeliveryTraceStore.getState()
    s.alias({ displayed: SELF, published: RECIPIENT })
    // La traccia arriva dopo: è l'ordine reale, i relay rispondono più tardi.
    s.recordSent(RECIPIENT, [{ relay: 'wss://nos.lol', ok: true }])
    expect(useDeliveryTraceStore.getState().get(SELF)?.sent).toHaveLength(1)
  })

  it('un id senza alias si legge direttamente', () => {
    useDeliveryTraceStore.getState().recordSeen(RECIPIENT, ['wss://nos.lol'])
    expect(useDeliveryTraceStore.getState().get(RECIPIENT)?.seen).toEqual(['wss://nos.lol'])
  })

  it('i relay di provenienza si UNISCONO invece di sostituirsi', () => {
    const s = useDeliveryTraceStore.getState()
    s.recordSeen(RECIPIENT, ['wss://nos.lol'])
    s.recordSeen(RECIPIENT, ['wss://relay.damus.io'])
    expect(useDeliveryTraceStore.getState().get(RECIPIENT)?.seen?.sort())
      .toEqual(['wss://nos.lol', 'wss://relay.damus.io'])
  })

  it('non duplica lo stesso relay visto due volte', () => {
    const s = useDeliveryTraceStore.getState()
    s.recordSeen(RECIPIENT, ['wss://nos.lol'])
    s.recordSeen(RECIPIENT, ['wss://nos.lol'])
    expect(useDeliveryTraceStore.getState().get(RECIPIENT)?.seen).toEqual(['wss://nos.lol'])
  })

  it('registrare gli esiti non cancella i relay di provenienza già noti', () => {
    const s = useDeliveryTraceStore.getState()
    s.recordSeen(RECIPIENT, ['wss://nos.lol'])
    s.recordSent(RECIPIENT, [{ relay: 'wss://nos.lol', ok: false, reason: 'blocked' }])
    const t = useDeliveryTraceStore.getState().get(RECIPIENT)
    expect(t?.seen).toEqual(['wss://nos.lol'])
    expect(t?.sent?.[0].reason).toBe('blocked')
  })

  it('unisce le pubblicazioni in due riprese invece di sostituirle', () => {
    // Caso reale: prima si pubblica sui relay noti, poi su quelli scoperti dopo
    // (l'inbox del destinatario). Sostituendo, i primi sparirebbero dal pannello.
    const s = useDeliveryTraceStore.getState()
    s.recordSent(RECIPIENT, [{ relay: 'wss://nos.lol', ok: true }])
    s.recordSent(RECIPIENT, [{ relay: 'wss://inbox.flectos.com/x', ok: true }])
    const sent = useDeliveryTraceStore.getState().get(RECIPIENT)?.sent ?? []
    expect(sent.map((o) => o.relay).sort()).toEqual(['wss://inbox.flectos.com/x', 'wss://nos.lol'])
  })

  it('un nuovo esito sullo STESSO relay aggiorna il precedente', () => {
    const s = useDeliveryTraceStore.getState()
    s.recordSent(RECIPIENT, [{ relay: 'wss://nos.lol', ok: false, reason: 'timeout' }])
    s.recordSent(RECIPIENT, [{ relay: 'wss://nos.lol', ok: true }])
    const sent = useDeliveryTraceStore.getState().get(RECIPIENT)?.sent ?? []
    expect(sent).toHaveLength(1)
    expect(sent[0].ok).toBe(true)
  })

  it('con ENTRAMBE le tracce presenti, vince quella aliasata', () => {
    // Il caso che ha nascosto il bug: per un messaggio inviato esiste anche la
    // traccia della copia per se', salvata proprio con l'id mostrato in chat.
    // Cercando prima l'id diretto si mostravano i propri relay invece di quelli
    // del destinatario — e sembrava solo che mancassero i dati.
    const s = useDeliveryTraceStore.getState()
    s.recordSent(SELF, [{ relay: 'wss://miei-relay.example', ok: true }])
    s.alias({ displayed: SELF, published: RECIPIENT })
    s.recordSent(RECIPIENT, [{ relay: 'wss://inbox.flectos.com/x', ok: true }])
    expect(useDeliveryTraceStore.getState().get(SELF)?.sent?.[0].relay)
      .toBe('wss://inbox.flectos.com/x')
  })

  it('un id sconosciuto non ha traccia', () => {
    expect(useDeliveryTraceStore.getState().get('c'.repeat(64))).toBeUndefined()
  })
})
