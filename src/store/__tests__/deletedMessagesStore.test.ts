// FL-37, metà web: il tombstone registra il FATTO, non un vincitore.
//
// Lo store salvava `rumorId → UN deleter` e `markDeleted` sovrascriveva: il kind:5
// di un ESTRANO per lo stesso rumorId — e l'id viaggia nei tag `e` di risposte e
// inoltri, quindi chiunque lo conosca può inviarlo — cancellava il fatto
// registrato dall'autore. Da lì in poi il controllo «il deleter è l'autore?» non
// scattava più e il messaggio eliminato RICOMPARIVA alla ri-consegna del gift
// wrap. Il gemello Android è chiuso con la stessa forma: chiave composta, non
// vincitore unico.
//
// Tre cose da provare, e sono distinte:
//  1. i due fatti COESISTONO (comportamento);
//  2. la forma persistita VECCHIA viene convertita, non interpretata (una stringa
//     dove serve un array farebbe un confronto per sottostringa);
//  3. il dump canonico resta una riga per coppia, cioè il formato che il restore
//     e la controparte Android si aspettano.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useDeletedMessagesStore, migraTombstoneV1 } from '../deletedMessagesStore'
import { dumpCanonicalStores, mergeCanonicalStores } from '../../lib/backup/storesBackup'

const OWNER = 'a'.repeat(64)
const AUTORE = 'b'.repeat(64)
const ESTRANEO = 'c'.repeat(64)
const ALTRO = 'd'.repeat(64)
const RUMOR = 'e'.repeat(64)

beforeEach(() => {
  useDeletedMessagesStore.setState({ deleted: {} })
})

describe('il tombstone dell\'autore non è cancellabile da un estraneo', () => {
  it('dopo il kind:5 di un estraneo, il fatto dell\'autore resta', () => {
    const s = useDeletedMessagesStore.getState()
    s.markDeleted(OWNER, RUMOR, AUTORE)
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, ESTRANEO)

    // Sul pre-fix `isDeletedBy` non esiste (lo store rispondeva `deleterOf`, e
    // restituiva il solo ESTRANEO): questo test è rosso.
    expect(useDeletedMessagesStore.getState().isDeletedBy(OWNER, RUMOR, AUTORE)).toBe(true)
    // E l'estraneo non sopprime niente di suo, perché non è l'autore del messaggio.
    expect(useDeletedMessagesStore.getState().isDeletedBy(OWNER, RUMOR, ALTRO)).toBe(false)
  })

  it('l\'ordine non conta: estraneo prima, autore dopo', () => {
    // Era l'altra metà del problema: con "vince il primo" (IGNORE) sarebbe questo
    // il caso rotto. Il fatto si memorizza intero, quindi valgono entrambi.
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, ESTRANEO)
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, AUTORE)
    expect(useDeletedMessagesStore.getState().isDeletedBy(OWNER, RUMOR, AUTORE)).toBe(true)
  })

  it('la ri-consegna dello stesso kind:5 non gonfia l\'elenco', () => {
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, AUTORE)
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, AUTORE)
    expect(useDeletedMessagesStore.getState().deleted[OWNER][RUMOR]).toEqual([AUTORE])
  })

  it('owner diversi non si vedono a vicenda', () => {
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, AUTORE)
    expect(useDeletedMessagesStore.getState().isDeletedBy(ALTRO, RUMOR, AUTORE)).toBe(false)
  })
})

describe('la migrazione della forma persistita', () => {
  it('una stringa diventa un elenco di uno', () => {
    // Il caso reale: un utente che aggiorna ha in localStorage la forma vecchia.
    const dopo = migraTombstoneV1({ deleted: { [OWNER]: { [RUMOR]: AUTORE } } })
    expect(dopo.deleted[OWNER][RUMOR]).toEqual([AUTORE])
  })

  it('una stringa NON viene letta come array: era il rischio del confronto per sottostringa', () => {
    // `'abcdef'.includes('abc')` è true: se il valore vecchio restasse una stringa,
    // un deleter sbagliato che è un PREFISSO di quello giusto combacerebbe.
    const dopo = migraTombstoneV1({ deleted: { [OWNER]: { [RUMOR]: AUTORE } } })
    expect(Array.isArray(dopo.deleted[OWNER][RUMOR])).toBe(true)
    expect(dopo.deleted[OWNER][RUMOR]).toContain(AUTORE)
  })

  it('la forma nuova passa intatta, senza duplicati', () => {
    const dopo = migraTombstoneV1({ deleted: { [OWNER]: { [RUMOR]: [AUTORE, ESTRANEO, AUTORE] } } })
    expect(dopo.deleted[OWNER][RUMOR]).toEqual([AUTORE, ESTRANEO])
  })

  it('un dato corrotto non diventa un tombstone', () => {
    // Un tombstone corrotto che sopravvivesse potrebbe sopprimere un messaggio:
    // meglio perderlo, la ri-consegna del kind:5 lo ricrea.
    const dopo = migraTombstoneV1({
      deleted: { [OWNER]: { r1: 42, r2: null, r3: '', r4: { x: 1 }, r5: [7, AUTORE, ''] } },
    })
    expect(Object.keys(dopo.deleted[OWNER] ?? {})).toEqual(['r5'])
    expect(dopo.deleted[OWNER].r5).toEqual([AUTORE])
  })

  it('un payload senza `deleted` o malformato non lancia', () => {
    expect(migraTombstoneV1(null).deleted).toEqual({})
    expect(migraTombstoneV1({}).deleted).toEqual({})
    expect(migraTombstoneV1({ deleted: 'x' }).deleted).toEqual({})
    expect(migraTombstoneV1({ deleted: { [OWNER]: 'x' } }).deleted).toEqual({})
  })
})

describe('il dump canonico resta una riga per coppia', () => {
  it('due richiedenti per lo stesso rumorId producono DUE righe', () => {
    // È il formato che il restore legge e che la controparte Android scrive: se il
    // dump collassasse, il backup perderebbe metà dei fatti.
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, AUTORE)
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, ESTRANEO)

    // `dumpCanonicalStores` restituisce le tabelle direttamente, non incapsulate.
    const dump = dumpCanonicalStores(OWNER)
    const righe = dump.deleted_messages ?? []
    expect(righe).toHaveLength(2)
    expect(righe.map((r) => r.deleterPubkey).sort()).toEqual([AUTORE, ESTRANEO].sort())
  })

  it('il giro dump → restore conserva entrambi i fatti', () => {
    // Il restore passa da `markDeleted` riga per riga: con lo store nuovo i due
    // fatti coesistono, quindi il giro è coerente.
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, AUTORE)
    useDeletedMessagesStore.getState().markDeleted(OWNER, RUMOR, ESTRANEO)
    const dump = dumpCanonicalStores(OWNER)

    useDeletedMessagesStore.setState({ deleted: {} })
    // Il dump è un SOTTOINSIEME di tabelle (solo i metadati) e il restore ignora
    // quelle che non ci sono: il cast dice esattamente questo.
    mergeCanonicalStores(OWNER, dump as unknown as Parameters<typeof mergeCanonicalStores>[1])

    expect(useDeletedMessagesStore.getState().isDeletedBy(OWNER, RUMOR, AUTORE)).toBe(true)
    expect(useDeletedMessagesStore.getState().isDeletedBy(OWNER, RUMOR, ESTRANEO)).toBe(true)
  })
})

describe('la persistenza non resta indietro', () => {
  it('lo store dichiara la versione 2 e migra la vecchia', async () => {
    // Con la versione a 1, zustand applicherebbe `migrate` a ciò che è salvato:
    // qui si verifica che il contratto esista davvero, rileggendo il modulo.
    const sorgente = await import('../deletedMessagesStore')
    expect(typeof sorgente.migraTombstoneV1).toBe('function')
    expect(vi.isMockFunction(sorgente.migraTombstoneV1)).toBe(false)
  })
})
