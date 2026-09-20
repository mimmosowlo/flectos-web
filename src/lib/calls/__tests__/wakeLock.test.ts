// Wake Lock dello schermo durante una chiamata.
//
// Il lock serve a impedire che lo schermo si spenga, che su Android è la causa
// documentata della morte della traccia microfono (chromium:722335): senza, il
// recupero della traccia è l'unica rete — e i 12 secondi di silenzio li sente
// l'altra persona.
//
// Qui si verificano i tre comportamenti che rendono il lock utile invece che
// decorativo: si prende, si RIPRENDE al ritorno in primo piano (il browser lo
// rilascia da sé quando la pagina va nascosta), e si rilascia sempre.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { attivaWakeLockSchermo, wakeLockSupported } from '../wakeLock'

interface SentinellaFinta extends WakeLockSentinel {
  rilasciato: boolean
  autoRilascia: () => void
}

/** Il finto `document`: solo ciò che serve a `visibilitychange`. */
function documentFinto(iniziale: DocumentVisibilityState = 'visible') {
  const handlers = new Set<() => void>()
  const doc = {
    visibilityState: iniziale,
    addEventListener: (t: string, h: () => void) => { if (t === 'visibilitychange') handlers.add(h) },
    removeEventListener: (t: string, h: () => void) => { if (t === 'visibilitychange') handlers.delete(h) },
  }
  return {
    doc: doc as unknown as Document,
    listeners: () => handlers.size,
    diventa: (stato: DocumentVisibilityState) => {
      doc.visibilityState = stato
      for (const h of [...handlers]) h()
    },
  }
}

/** Il finto `navigator.wakeLock`: conta le richieste e sa auto-rilasciarsi. */
function navigatorFinto(conApi = true) {
  const richieste: SentinellaFinta[] = []
  const nav = conApi
    ? {
        wakeLock: {
          request: vi.fn(async (tipo: string) => {
            void tipo
            const sentinella = {
              rilasciato: false,
              released: false,
              release: vi.fn(async () => { sentinella.rilasciato = true }),
              addEventListener: (t: string, h: () => void) => {
                // Il browser rilascia da sé quando la pagina va nascosta: qui si
                // simula col metodo `autoRilascia`.
                if (t === 'release') (sentinella as { onRelease?: () => void }).onRelease = h
              },
              autoRilascia: () => {
                sentinella.rilasciato = true
                ;(sentinella as { onRelease?: () => void }).onRelease?.()
              },
            }
            richieste.push(sentinella as unknown as SentinellaFinta)
            return sentinella as unknown as WakeLockSentinel
          }),
        },
      }
    : {}
  return { nav: nav as unknown as Navigator, richieste }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  vi.unstubAllGlobals()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('attivaWakeLockSchermo', () => {
  it('prende il lock e lo rilascia alla fine', async () => {
    vi.stubGlobal('document', documentFinto().doc)
    const { nav, richieste } = navigatorFinto()
    vi.stubGlobal('navigator', nav)

    const rilascia = attivaWakeLockSchermo()
    await flush()
    expect(richieste).toHaveLength(1)

    rilascia()
    expect(richieste[0].release).toHaveBeenCalledTimes(1)
  })

  it('non tenta con la pagina nascosta, e riprende al ritorno', async () => {
    const doc = documentFinto('hidden')
    vi.stubGlobal('document', doc.doc)
    const { nav, richieste } = navigatorFinto()
    vi.stubGlobal('navigator', nav)

    const rilascia = attivaWakeLockSchermo()
    await flush()
    // Con il documento nascosto `request()` viene rifiutata dal browser.
    expect(richieste).toHaveLength(0)

    doc.diventa('visible')
    await flush()
    expect(richieste).toHaveLength(1)
    rilascia()
  })

  it('riprende il lock dopo che il browser lo ha rilasciato', async () => {
    const doc = documentFinto('visible')
    vi.stubGlobal('document', doc.doc)
    const { nav, richieste } = navigatorFinto()
    vi.stubGlobal('navigator', nav)

    const rilascia = attivaWakeLockSchermo()
    await flush()
    expect(richieste).toHaveLength(1)

    // Andare in secondo piano lo fa rilasciare al browser, non a noi. Senza
    // riacquisizione il lock varrebbe solo fino al primo passaggio in background,
    // cioè quasi mai per una chiamata che dura.
    doc.diventa('hidden')
    richieste[0].autoRilascia()
    doc.diventa('visible')
    await flush()
    expect(richieste).toHaveLength(2)

    rilascia()
  })

  it('non richiede due volte lo stesso lock', async () => {
    const doc = documentFinto('visible')
    vi.stubGlobal('document', doc.doc)
    const { nav, richieste } = navigatorFinto()
    vi.stubGlobal('navigator', nav)

    const rilascia = attivaWakeLockSchermo()
    await flush()
    doc.diventa('visible')
    doc.diventa('visible')
    await flush()
    expect(richieste).toHaveLength(1)
    rilascia()
  })

  it('dopo il rilascio non riprende più nulla', async () => {
    const doc = documentFinto('visible')
    vi.stubGlobal('document', doc.doc)
    const { nav, richieste } = navigatorFinto()
    vi.stubGlobal('navigator', nav)

    const rilascia = attivaWakeLockSchermo()
    await flush()
    rilascia()
    expect(doc.listeners()).toBe(0)

    doc.diventa('visible')
    await flush()
    expect(richieste).toHaveLength(1)
  })

  it('senza API non fa nulla e non rompe niente', async () => {
    vi.stubGlobal('document', documentFinto().doc)
    vi.stubGlobal('navigator', navigatorFinto(false).nav)
    expect(wakeLockSupported()).toBe(false)

    const rilascia = attivaWakeLockSchermo()
    expect(() => rilascia()).not.toThrow()
  })

  it('un rifiuto del browser non lancia', async () => {
    vi.stubGlobal('document', documentFinto().doc)
    vi.stubGlobal('navigator', {
      wakeLock: { request: vi.fn(async () => { throw new DOMException('denied', 'NotAllowedError') }) },
    } as unknown as Navigator)

    const rilascia = attivaWakeLockSchermo()
    await flush()
    expect(() => rilascia()).not.toThrow()
  })
})
