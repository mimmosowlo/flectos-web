// FL-33: il consenso prima di contattare l'host di un link condiviso.
//
// Il gate è in `SharePage`, che è un componente e quindi non ha un test in questo
// repo (non c'è infrastruttura di component test). Le due cose che si possono
// verificare qui sono la parte behaviorale della libreria — che la fetch porti
// `no-referrer` e che parta solo verso l'host giusto — e, sul sorgente, che il
// gate esista e che le stringhe del prompt siano in entrambe le lingue.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolveShare } from '../share'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('resolveShare non rivela da dove arriva la richiesta', () => {
  it('la fetch porta referrerPolicy: no-referrer', async () => {
    // La share-key sta nel FRAGMENT dell'URL, che il browser non trasmette: ma il
    // `Referer` lo decide il browser, e un proxy mal configurato non deve poter
    // ricostruire il percorso. Con `no-referrer` la richiesta non dice niente.
    const fetchFinto = vi.fn(async () => new Response('', { status: 404 }))
    vi.stubGlobal('fetch', fetchFinto)

    await expect(
      resolveShare('a'.repeat(64), 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'https://terzo.example'),
    ).rejects.toThrow()

    expect(fetchFinto).toHaveBeenCalledTimes(1)
    const [, init] = fetchFinto.mock.calls[0] as unknown as [string, RequestInit]
    expect(init?.referrerPolicy).toBe('no-referrer')
  })

  it('rifiuta un link con sha o server malformati PRIMA di qualunque fetch', async () => {
    const fetchFinto = vi.fn()
    vi.stubGlobal('fetch', fetchFinto)
    await expect(resolveShare('non-un-hash', 'x', 'https://terzo.example')).rejects.toThrow()
    await expect(resolveShare('a'.repeat(64), 'x', 'http://in-chiaro.example')).rejects.toThrow()
    expect(fetchFinto).not.toHaveBeenCalled()
  })
})

describe('il gate di consenso è cablato dove serve (sorgente)', () => {
  const page = () => readFileSync('src/components/drive/SharePage.tsx', 'utf8')

  it('la pagina applica la regola e ha un ramo di attesa', () => {
    const src = page()
    // Pre-fix queste falliscono: la pagina chiamava `resolveShare` subito, senza
    // chiedere niente a nessuno.
    expect(src).toContain('serveConsenso(')
    expect(src).toMatch(/consent === 'pending'/)
    expect(src).toContain("setConsent('granted')")
  })

  it('il consenso si chiede PRIMA della fetch', () => {
    const src = page()
    const gate = src.indexOf("consent !== 'granted'")
    const chiamata = src.indexOf('resolveShare(sha, k, srv)')
    expect(gate).toBeGreaterThan(-1)
    expect(chiamata).toBeGreaterThan(-1)
    expect(gate).toBeLessThan(chiamata)
  })

  it('le stringhe del prompt esistono in entrambe le lingue', () => {
    for (const f of ['src/i18n/locales/it.ts', 'src/i18n/locales/en.ts']) {
      const diz = readFileSync(f, 'utf8')
      for (const chiave of ['share.consent.title', 'share.consent.body', 'share.consent.confirm', 'share.consent.cancel', 'share.error.consentDenied']) {
        expect(diz, `${f} manca ${chiave}`).toContain(`'${chiave}'`)
      }
    }
  })
})

describe('il consenso è SUFFICIENTE: ogni fetch va a quell\'host, e a nessun altro', () => {
  // Verifica di completezza del fix, non del gate. Se i chunk potessero portarsi
  // dietro un server, il descriptor sarebbe un modo per far contattare al
  // destinatario un SECONDO host dopo il consenso — e il gate coprirebbe solo il
  // primo. Oggi `DriveChunk` non ha un campo server: l'URL si costruisce dal
  // parametro `server`, che è quello del link. Questa proprietà va fissata,
  // perché "i chunk possono stare su server diversi" è una funzione plausibile
  // che romperebbe la privacy in silenzio.
  it('`DriveChunk` non porta un server: l\'host è UNO, quello del link', () => {
    const src = readFileSync('src/lib/drive/manifest.ts', 'utf8')
    const m = /export interface DriveChunk \{([\s\S]*?)\}n/.exec(src) ?? /export interface DriveChunk \{([\s\S]*?)\}/
      .exec(src)
    expect(m, 'interfaccia DriveChunk non trovata').toBeTruthy()
    const campi = [...(m as RegExpExecArray)[1].matchAll(/^\s*(\w+)\??:/gm)].map((x) => x[1])
    expect(campi).toEqual(['sha256', 'size'])
  })

  it('i due percorsi di download costruiscono l\'URL dal parametro `server`', () => {
    const src = readFileSync('src/lib/drive/driveService.ts', 'utf8')
    // `fetchDecryptChunk(server, sha, key)`: server è un parametro senza default
    // nascosto, quindi chi chiama lo decide — e chi chiama (SharePage) ha già
    // chiesto il consenso per quell'host.
    expect(src).toMatch(/fetchDecryptChunk\(server,/)
    expect(src).toMatch(/function fetchDecryptChunk\(\s*server: string/)
  })
})
