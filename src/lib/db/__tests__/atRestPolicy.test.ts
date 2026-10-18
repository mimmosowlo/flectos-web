// FL-06 (audit 2026-09-21): la cifratura at-rest era fail-open.
//
// La regola: senza DB key e senza consenso ESPLICITO al chiaro, una scrittura non
// finisce in IndexedDB in chiaro — va in coda e parte da sola quando la chiave
// arriva. Qui si testa la decisione (pura) e la coda, che è la parte che può
// rompersi in silenzio: l'ordine, il conteggio, un'operazione che fallisce, e
// un'operazione che si RI-accoda (chiave sparita nel frattempo: non deve far
// girare il ciclo all'infinito).
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  atRestWriteMode,
  atRestRequestedFor,
  deferWrite,
  deferredWriteCount,
  flushDeferredWrites,
  dropDeferredWrites,
  drainDeferredWritesForTest,
  setDeferredWriteOwner,
  cancelDeferredWrites,
} from '../atRestPolicy'
import { useAtRestStore } from '../../../store/atRestStore'

describe('atRestRequestedFor', () => {
  it('login locali: la cifratura e richiesta per costruzione (la chiave si deriva)', () => {
    // L'opzione in Impostazioni riguarda i signer remoti; per nsec/generated la
    // chiave si deriva sempre, quindi il chiaro non e' mai "voluto".
    expect(atRestRequestedFor('nsec', false)).toBe(true)
    expect(atRestRequestedFor('generated', false)).toBe(true)
  })

  it('login remoti: dipende dall opzione', () => {
    expect(atRestRequestedFor('nip07', true)).toBe(true)
    expect(atRestRequestedFor('nip46', true)).toBe(true)
    expect(atRestRequestedFor('nip07', false)).toBe(false)
    expect(atRestRequestedFor('nip46', false)).toBe(false)
  })

  it('nessuna identita: non richiesta', () => {
    expect(atRestRequestedFor(null, true)).toBe(false)
  })
})

describe('atRestWriteMode', () => {
  it('con la chiave si cifra, sempre', () => {
    expect(atRestWriteMode({ hasKey: true, atRestRequested: true, plaintextOptIn: false })).toBe('encrypt')
    // Anche con l'opt-in al chiaro: la chiave c'e', quindi si cifra. L'opt-in non
    // declassa i dati esistenti, decide solo cosa fare QUANDO la chiave manca.
    expect(atRestWriteMode({ hasKey: true, atRestRequested: true, plaintextOptIn: true })).toBe('encrypt')
  })

  it('senza chiave e senza consenso si RINVIA (il comportamento pre-fix era scrivere in chiaro)', () => {
    expect(atRestWriteMode({ hasKey: false, atRestRequested: true, plaintextOptIn: false })).toBe('defer')
  })

  it('senza chiave ma con consenso esplicito si scrive in chiaro', () => {
    expect(atRestWriteMode({ hasKey: false, atRestRequested: true, plaintextOptIn: true })).toBe('plaintext')
  })

  it('cifratura NON richiesta: si scrive in chiaro, NON si rinvia', () => {
    // La regressione da non introdurre: un login remoto con l'opzione SPENTA non
    // avra' mai una chiave. Rinviare qui significherebbe non salvare mai nulla.
    expect(atRestWriteMode({ hasKey: false, atRestRequested: false, plaintextOptIn: false })).toBe('plaintext')
    expect(atRestWriteMode({ hasKey: false, atRestRequested: false, plaintextOptIn: true })).toBe('plaintext')
  })
})

describe('coda delle scritture rinviate', () => {
  beforeEach(() => {
    drainDeferredWritesForTest()
    useAtRestStore.getState().setPlaintextOptIn(false)
  })

  it('accoda e conta, in ordine di arrivo', async () => {
    const ordine: number[] = []
    deferWrite(async () => { ordine.push(1) })
    deferWrite(async () => { ordine.push(2) })
    deferWrite(async () => { ordine.push(3) })
    expect(deferredWriteCount()).toBe(3)
    expect(useAtRestStore.getState().inCoda).toBe(3)

    const fatte = await flushDeferredWrites()
    expect(fatte).toBe(3)
    // L'ordine conta: un aggiornamento deve essere eseguito DOPO la creazione.
    expect(ordine).toEqual([1, 2, 3])
    expect(deferredWriteCount()).toBe(0)
    expect(useAtRestStore.getState().inCoda).toBe(0)
  })

  it('una scrittura che fallisce non blocca le successive', async () => {
    const fatte: string[] = []
    deferWrite(async () => { throw new Error('boom') })
    deferWrite(async () => { fatte.push('dopo') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const n = await flushDeferredWrites()
    warn.mockRestore()
    expect(fatte).toEqual(['dopo'])
    expect(n).toBe(1) // la fallita non conta come eseguita
    expect(deferredWriteCount()).toBe(1) // failed data remains retryable
  })

  it("un'operazione che si RI-accoda (chiave sparita) resta in coda e non fa girare il ciclo", async () => {
    let giri = 0
    deferWrite(async () => {
      giri++
      // Caso reale: durante il flush arriva un logout, la chiave sparisce e la
      // scrittura si rimette in coda. Il ciclo deve fermarsi e lasciarla li'.
      if (giri < 100) deferWrite(async () => { giri++ })
    })
    const n = await flushDeferredWrites()
    expect(n).toBe(1)
    expect(giri).toBe(1)
    expect(deferredWriteCount()).toBe(1) // resta in attesa del prossimo sblocco
  })

  it('flush su coda vuota è un no-op', async () => {
    expect(await flushDeferredWrites()).toBe(0)
  })

  it('il consenso al chiaro non svuota la coda da solo: la esegue (e le operazioni decidono)', async () => {
    // La coda contiene la scrittura ORIGINALE, che rivaluta il modo: con l'opt-in
    // attivo si comporta come prima del fix. Qui si verifica che il flush la esegua
    // davvero e che il modo visto dall'operazione sia quello nuovo.
    const modi: string[] = []
    deferWrite(async () => {
      modi.push(atRestWriteMode({
        hasKey: false,
        atRestRequested: useAtRestStore.getState().richiesta,
        plaintextOptIn: useAtRestStore.getState().plaintextOptIn,
      }))
    })
    useAtRestStore.getState().setPlaintextOptIn(true)
    await flushDeferredWrites()
    expect(modi).toEqual(['plaintext'])
  })
})

describe('dropDeferredWrites (cambio identità)', () => {
  beforeEach(() => {
    drainDeferredWritesForTest()
  })

  it('butta via la coda senza eseguirla: i dati di A non finiscono nel DB di B', async () => {
    let eseguita = false
    deferWrite(async () => { eseguita = true })
    expect(deferredWriteCount()).toBe(1)
    dropDeferredWrites()
    expect(deferredWriteCount()).toBe(0)
    expect(useAtRestStore.getState().inCoda).toBe(0)
    // Nemmeno un flush successivo la esegue: non è più in coda.
    await flushDeferredWrites()
    expect(eseguita).toBe(false)
  })
})

describe('retry and account generation', () => {
  beforeEach(() => drainDeferredWritesForTest())
  it('a transient error is retryable without repeating completed writes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let attempts = 0, successes = 0
    deferWrite(async () => { if (++attempts === 1) throw new Error('temporary'); successes++ })
    expect(await flushDeferredWrites()).toBe(0)
    expect(deferredWriteCount()).toBe(1)
    expect(await flushDeferredWrites()).toBe(1)
    expect(successes).toBe(1); expect(deferredWriteCount()).toBe(0); warn.mockRestore()
  })
  it('a cancelled in-flight entry is not requeued after account switch', async () => {
    setDeferredWriteOwner('A')
    let enter!: () => void, resume!: () => void
    const started = new Promise<void>(r => { enter = r }), pause = new Promise<void>(r => { resume = r })
    let wrote = false
    deferWrite(async isCurrent => { enter(); await pause; if (isCurrent()) wrote = true }, { tags: ['message:m'] })
    const flushing = flushDeferredWrites(); await started
    cancelDeferredWrites('message:m', 'A'); setDeferredWriteOwner('B'); resume(); await flushing
    setDeferredWriteOwner('A'); await flushDeferredWrites()
    expect(wrote).toBe(false); expect(deferredWriteCount()).toBe(0)
  })
})
