// fetchAndStoreProfile: copertura del background-retry schedulato dopo un timeout
// persistente (purplepag.es irraggiungibile, damus 503 sporadici sul WS upgrade).
//
// Il bug originale era: un relay giù → fetch va in timeout → cache "failed" per 15s
// → l'utente vede npub sul contatto anche dopo che il relay è tornato. Senza un
// trigger esterno (nuovo messaggio, cambio tab) il TTL non si "consuma" mai.
//
// Il fix: dopo il secondo timeout (retry one-shot in doFetch), scheduleBackgroundRetry
// schedula un terzo tentativo a 10-20s. Se riesce, lo store si aggiorna e l'UI
// passa da npub al nome senza intervento dell'utente.
//
// Limite: il BG retry, se FALLISCE a sua volta, NON ne schedula un altro (no pile).
// Il prossimo trigger esterno (nuovo messaggio, riapertura chat) ne gestirà uno
// nuovo. Vedi `skipBackgroundRetry` in profile.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fetchAndStoreProfile, cancelBackgroundProfileRetries } from '../profile'
import { useProfileStore } from '../../../store/profileStore'
import type { NostrClient } from '../client'
import type { Event } from 'nostr-tools'

const PUBKEY = 'a'.repeat(64)

// encryptedStorage usa localStorage; in Node lo stubbiamo per non far saltare i
// test. Lo store resta funzionante in-memory anche senza persistenza reale.
const _ls = (() => {
  const m: Record<string, string> = {}
  return {
    getItem: (k: string) => k in m ? m[k] : null,
    setItem: (k: string, v: string) => { m[k] = v },
    removeItem: (k: string) => { delete m[k] },
    clear: () => { for (const k of Object.keys(m)) delete m[k] },
  }
})()
;(globalThis as any).localStorage = _ls

// Client finto: fetchProfile ritorna l'esito programmato dal test, in sequenza.
function makeClient(outcomes: Array<Event | 'no-profile' | 'timeout'>) {
  let i = 0
  return {
    fetchProfile: vi.fn(async (_pubkey: string) => {
      const o = outcomes[Math.min(i, outcomes.length - 1)]
      i++
      return o
    })
  } as unknown as NostrClient
}

// Mock di un evento kind:0 valido (JSON content).
function kind0Event(meta: Record<string, unknown>) {
  return { content: JSON.stringify(meta) } as unknown as Event
}

// doFetch ha un backoff interno (1-2.5s) sul retry: con i fake-timer,
// quel setTimeout non scatta da solo e il test si appende. Promise.all fa
// avanzare i timer IN PARALLELO all'await di fetchAndStoreProfile, così la
// promise interna si risolve e il chiamante può controllare l'esito finale.
const BACKOFF_MS = 3_000
function call<T>(p: Promise<T>) {
  return Promise.all([p, vi.advanceTimersByTimeAsync(BACKOFF_MS)]).then(([v]) => v)
}

beforeEach(() => {
  vi.useFakeTimers()
  useProfileStore.setState({ profiles: {} })
  cancelBackgroundProfileRetries()
})

afterEach(() => {
  vi.useRealTimers()
  cancelBackgroundProfileRetries()
})

describe('fetchAndStoreProfile — background retry', () => {
  it('dopo 2 timeout schedula un BG retry che riparte davvero', async () => {
    const client = makeClient(['timeout', 'timeout'])
    await call(fetchAndStoreProfile(client, PUBKEY))
    expect(useProfileStore.getState().getProfile(PUBKEY)?.fetchFailed).toBe(true)

    // Prima della scadenza: nessun nuovo fetch.
    expect(client.fetchProfile).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(client.fetchProfile).toHaveBeenCalledTimes(2)

    // Dopo il timer (>10s): il BG retry parte (internal backoff 1-2.5s incluso).
    await vi.advanceTimersByTimeAsync(20_000)
    expect(client.fetchProfile).toHaveBeenCalledTimes(4)
  })

  it('se il BG retry riesce, lo store passa da npub al nome', async () => {
    // timeout, timeout (primo tentativo), poi evento valido (BG retry).
    const ev = kind0Event({ name: 'Mario', display_name: 'Marietto' })
    const client = makeClient(['timeout', 'timeout', ev, ev])
    await call(fetchAndStoreProfile(client, PUBKEY))
    expect(useProfileStore.getState().getProfile(PUBKEY)?.fetchFailed).toBe(true)

    // Srotola il timer del BG retry (fino a 20s + backoff interno).
    await vi.advanceTimersByTimeAsync(25_000)

    const p = useProfileStore.getState().getProfile(PUBKEY)
    expect(p?.fetchFailed).toBeUndefined()
    expect(p?.name).toBe('Mario')
    expect(p?.display_name).toBe('Marietto')
  })

  it('NON schedula due BG retry per lo stesso pubkey (no pile)', async () => {
    const client = makeClient(['timeout', 'timeout'])
    // Due chiamate concorrenti sullo stesso pubkey: il dedup in-flight ne
    // deve collassare in una sola esecuzione di doFetch. Se il BG retry
    // raddoppiasse, due fetchAndStoreProfile concorrenti produrrebbero 4
    // chiamate di fetchProfile (2 per ciascuna) + 4 di BG retry = 8 totali.
    const p1 = fetchAndStoreProfile(client, PUBKEY)
    const p2 = fetchAndStoreProfile(client, PUBKEY)
    await call(Promise.all([p1, p2]))
    expect(client.fetchProfile).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(30_000)
    // Esattamente un BG retry (con backoff interno = 2 chiamate). Se ne
    //schedulasse due, vedremmo 6 chiamate.
    expect(client.fetchProfile).toHaveBeenCalledTimes(4)
  })

  it('se il BG retry FALLISCE, NON ne schedula un altro (no pile ricorsiva)', async () => {
    // Tutti timeout. Il BG retry deve fare i suoi 2 tentativi, poi fermarsi.
    const client = makeClient(['timeout', 'timeout'])
    await call(fetchAndStoreProfile(client, PUBKEY))
    await vi.advanceTimersByTimeAsync(30_000)
    // 2 (primo tentativo) + 2 (BG retry) = 4. Se ricorsivo, sarebbero 6 o più.
    expect(client.fetchProfile).toHaveBeenCalledTimes(4)

    // Altro tempo che passa: nessuna nuova chiamata.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(client.fetchProfile).toHaveBeenCalledTimes(4)
  })

  it('cancelBackgroundProfileRetries annulla i timer pendenti', async () => {
    const client = makeClient(['timeout', 'timeout'])
    await call(fetchAndStoreProfile(client, PUBKEY))
    cancelBackgroundProfileRetries()
    await vi.advanceTimersByTimeAsync(30_000)
    // Nessun fetch in più: il timer è stato cancellato.
    expect(client.fetchProfile).toHaveBeenCalledTimes(2)
  })

  it('se il segnale parte cancellato, NON schedula il BG retry', async () => {
    const client = makeClient(['timeout', 'timeout'])
    const signal = { cancelled: true }
    await call(fetchAndStoreProfile(client, PUBKEY, signal))
    await vi.advanceTimersByTimeAsync(30_000)
    // Il segnale già cancellato blocca doFetch dopo il primo fetch.
    // Niente BG retry perché il segnale viene controllato prima di schedulare.
    expect(client.fetchProfile).toHaveBeenCalledTimes(1)
  })

  it('se il segnale si cancella MENTRE il BG retry è in volo, salta il fetch', async () => {
    const client = makeClient(['timeout', 'timeout'])
    const signal = { cancelled: false }
    await call(fetchAndStoreProfile(client, PUBKEY, signal))
    // Simula l'unmount del componente mentre il BG retry deve ancora partire.
    signal.cancelled = true
    await vi.advanceTimersByTimeAsync(30_000)
    // Il BG retry timer controlla signal.cancelled PRIMA di chiamare
    // fetchAndStoreProfile → salta tutto.
    expect(client.fetchProfile).toHaveBeenCalledTimes(2)
  })

  it('primo fetch riuscito → nessun BG retry', async () => {
    const ev = kind0Event({ name: 'Mario' })
    const client = makeClient([ev])
    await call(fetchAndStoreProfile(client, PUBKEY))
    expect(client.fetchProfile).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(client.fetchProfile).toHaveBeenCalledTimes(1)
  })

  it('"no-profile" → nessun BG retry (TTL standard 60s è sufficiente)', async () => {
    const client = makeClient(['no-profile'])
    await call(fetchAndStoreProfile(client, PUBKEY))
    expect(client.fetchProfile).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(client.fetchProfile).toHaveBeenCalledTimes(1)
  })
})

// ── Cambio di identità apparente (F-19) ─────────────────────────────────────
//
// Il rilevamento vero sta in profileChange.ts, con i suoi test. Qui si verifica
// il CONTORNO: quando l'avviso deve scattare e — soprattutto — quando NO.
// Un avviso che scatta anche quando non deve insegna a ignorarlo, ed è il modo
// più rapido di renderlo inutile proprio quando servirebbe.
describe('avviso di cambio identità', () => {
  const ALTRO = 'b'.repeat(64)

  function kind0(meta: Record<string, unknown>, createdAt: number) {
    return { content: JSON.stringify(meta), created_at: createdAt } as unknown as Event
  }

  beforeEach(async () => {
    const { useIdentityChangeStore } = await import('../../../store/identityChangeStore')
    useIdentityChangeStore.setState({ pending: {} })
    useProfileStore.setState({ profiles: {} })
    const { useAuthStore } = await import('../../../store/authStore')
    useAuthStore.setState({ publicKey: PUBKEY } as never)
  })

  async function pending(pk: string) {
    const { useIdentityChangeStore } = await import('../../../store/identityChangeStore')
    return useIdentityChangeStore.getState().get(pk)
  }

  it('un nome cambiato in un evento più recente viene segnalato', async () => {
    const client = makeClient([kind0({ display_name: 'Alice' }, 100), kind0({ display_name: 'Bob' }, 200)])
    await call(fetchAndStoreProfile(client, ALTRO))
    useProfileStore.setState((s) => ({ profiles: { ...s.profiles, [ALTRO]: { ...s.profiles[ALTRO], fetchedAt: 0 } } }))
    await call(fetchAndStoreProfile(client, ALTRO))

    expect((await pending(ALTRO))?.cambi).toEqual([{ campo: 'nome', prima: 'Alice', dopo: 'Bob' }])
  })

  it('un evento PIÙ VECCHIO non sovrascrive e non avvisa', async () => {
    // `profilePool.get` tiene il created_at maggiore fra chi ha risposto IN
    // TEMPO: un relay lento in un giro e presente nel successivo fa vincere una
    // versione diversa. Senza questo controllo il profilo oscillerebbe fra due
    // copie entrambe legittime, e l'avviso scatterebbe a ogni oscillazione.
    const client = makeClient([kind0({ display_name: 'Bob' }, 200), kind0({ display_name: 'Alice' }, 100)])
    await call(fetchAndStoreProfile(client, ALTRO))
    useProfileStore.setState((s) => ({ profiles: { ...s.profiles, [ALTRO]: { ...s.profiles[ALTRO], fetchedAt: 0 } } }))
    await call(fetchAndStoreProfile(client, ALTRO))

    expect(await pending(ALTRO)).toBeNull()
    // E il profilo resta quello nuovo, non torna indietro.
    expect(useProfileStore.getState().getProfile(ALTRO)?.display_name).toBe('Bob')
  })

  it('il PROPRIO profilo non genera avvisi', async () => {
    // Modificarlo da un altro device è una cosa che ci si è fatti da soli.
    const client = makeClient([kind0({ display_name: 'Io' }, 100), kind0({ display_name: 'Io2' }, 200)])
    await call(fetchAndStoreProfile(client, PUBKEY))
    useProfileStore.setState((s) => ({ profiles: { ...s.profiles, [PUBKEY]: { ...s.profiles[PUBKEY], fetchedAt: 0 } } }))
    await call(fetchAndStoreProfile(client, PUBKEY))

    expect(await pending(PUBKEY)).toBeNull()
  })

  it('il primo fetch non avvisa mai', async () => {
    const client = makeClient([kind0({ display_name: 'Alice' }, 100)])
    await call(fetchAndStoreProfile(client, ALTRO))
    expect(await pending(ALTRO)).toBeNull()
  })

  it('un profilo in cache SENZA created_at non avvisa, ma si allinea', async () => {
    // Cache scritta da una versione precedente: non si può sapere se l'evento
    // in arrivo sia più nuovo o più vecchio. Avvisare qui vorrebbe dire una
    // raffica di falsi al primo avvio dopo l'aggiornamento.
    useProfileStore.setState({
      profiles: { [ALTRO]: { pubkey: ALTRO, display_name: 'Alice', fetchedAt: 0 } },
    })
    const client = makeClient([kind0({ display_name: 'Bob' }, 200)])
    await call(fetchAndStoreProfile(client, ALTRO))

    expect(await pending(ALTRO)).toBeNull()
    expect(useProfileStore.getState().getProfile(ALTRO)?.eventCreatedAt).toBe(200)
  })
})
