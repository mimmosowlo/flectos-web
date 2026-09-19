// I due elenchi dei percorsi devono coincidere.
//
// `public/_redirects` fa rispondere 200 a un percorso; `PERCORSI_HASH` lo fa
// instradare. Servono entrambi, e mancarne uno non produce nessun errore:
//
//   - nel solo `_redirects` → la pagina risponde 200 e mostra la CHAT (era il
//     caso di `/security`, cioe' proprio l'URL che `security.txt` pubblica nel
//     campo `Policy` a chi cerca come segnalare una vulnerabilita');
//   - nel solo `PERCORSI_HASH` → la pagina risponde 404 prima che l'app parta,
//     e la riscrittura non viene mai eseguita.
//
// Due elenchi scritti a mano divergono: e' successo. Questo test e' il posto in
// cui la divergenza diventa rumorosa.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PERCORSI_HASH, combacia } from '../percorsiHash'

const redirects = readFileSync(
  fileURLToPath(new URL('../../../../public/_redirects', import.meta.url)),
  'utf8',
)

/**
 * I percorsi sorgente dichiarati in `_redirects`, normalizzati.
 *
 * Una regola con un parametro (`/s/:sha`) diventa il suo PREFISSO (`/s/`):
 * e' la forma in cui `PERCORSI_HASH` la esprime, perche' il client non
 * conosce il valore del parametro e deve riconoscere tutto cio' che sta sotto.
 */
function sorgentiDiRedirects(): string[] {
  return redirects
    .split('\n')
    .map((r) => r.trim())
    .filter((r) => r !== '' && !r.startsWith('#'))
    .map((r) => r.split(/\s+/)[0])
    .map((r) => (r.includes('/:') ? `${r.slice(0, r.indexOf('/:'))}/` : r))
}

describe('i percorsi serviti e i percorsi instradati coincidono', () => {
  it('il file _redirects e’ leggibile e ha delle regole', () => {
    // Guardia sul guardiano: un percorso sbagliato darebbe un elenco vuoto, e
    // un confronto fra due insiemi vuoti passa sempre.
    expect(redirects).toContain('/index.html')
    expect(sorgentiDiRedirects().length).toBeGreaterThan(5)
  })

  it('ogni percorso servito da _redirects e’ anche instradato', () => {
    const mancanti = sorgentiDiRedirects().filter((p) => !PERCORSI_HASH.includes(p as never))
    expect(
      mancanti,
      'questi percorsi rispondono 200 ma mostrerebbero la chat invece della loro pagina',
    ).toEqual([])
  })

  it('ogni percorso instradato e’ anche servito da _redirects', () => {
    const serviti = new Set(sorgentiDiRedirects())
    const mancanti = PERCORSI_HASH.filter((p) => !serviti.has(p))
    expect(
      mancanti,
      'questi percorsi verrebbero riscritti, ma rispondono 404 prima che l’app parta',
    ).toEqual([])
  })
})

describe('il riconoscimento del percorso', () => {
  it.each(['/privacy', '/terms', '/security', '/login', '/drive', '/nip05', '/admin/reminders'])(
    'riconosce %s',
    (p) => expect(combacia(p)).toBe(true),
  )

  it('riconosce i sottopercorsi e il parametro di /s/', () => {
    expect(combacia('/group/join')).toBe(true)
    expect(combacia('/s/abc123')).toBe(true)
    expect(combacia('/drive/cartella')).toBe(true)
  })

  it('non riconosce un percorso che comincia come uno vero', () => {
    // `/nip05-truffa` non e' `/nip05`: senza la barra nel confronto verrebbe
    // riscritto in un frammento che nessuna rotta conosce, e l'utente
    // finirebbe sulla home con una URL che sembra sua.
    expect(combacia('/nip05-truffa')).toBe(false)
    expect(combacia('/privacy-policy')).toBe(false)
  })

  it('non riconosce la radice ne’ gli asset', () => {
    expect(combacia('/')).toBe(false)
    expect(combacia('/assets/index-abc.js')).toBe(false)
    expect(combacia('/it/')).toBe(false)
  })
})
