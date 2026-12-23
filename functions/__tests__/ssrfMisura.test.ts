// FL-11 — il guardiano della MISURA, non del fix.
//
// FL-11 (SSRF per DNS rebinding su /blossom/mirror) si chiude in un modo solo:
// misurando se l'egress dei Workers raggiunge un indirizzo privato. Finché la
// misura non gira, la severità resta un'ipotesi. Questo test tiene in piedi le
// proprietà che rendono la misura una misura, perché un artefatto che si degrada
// in silenzio è peggio di un artefatto assente:
//
//  1. **importa la guardia vera**, non una copia. Se il probe rifacesse il
//     controllo per conto suo, misurerebbe una cosa che non è il codice spedito:
//     il valore della misura è che la guardia dice `ok` sul nome e poi è la
//     CONNESSIONE a decidere.
//  2. **copre le quattro categorie di indirizzo** (loopback, 10/8, link-local
//     metadata, 192.168/16) e ha un **controllo positivo** pubblico: senza il
//     controllo, un fallimento sui nomi privati non distinguerebbe «l'egress è
//     filtrato» da «il probe non ha rete».
//  3. **non entra nel sito**: vive in `workers/`, e nessun file delle Pages
//     Functions lo cita. Un probe che finisse nel bundle delle Functions
//     porterebbe codice di misura in produzione.
//  4. **la lettura dell'esito è scritta**: le tre righe della tabella nel README
//     (privati bloccati / raggiunti / non conclusivo) e la conseguenza su FL-11.
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const radice = fileURLToPath(new URL('../..', import.meta.url))
const probe = join(radice, 'workers/ssrf-probe')
const sorgente = existsSync(join(probe, 'src/index.ts')) ? readFileSync(join(probe, 'src/index.ts'), 'utf8') : ''
const readme = existsSync(join(probe, 'README.md')) ? readFileSync(join(probe, 'README.md'), 'utf8') : ''

/** Ogni file .ts sotto functions/, esclusi i test (non finiscono nel bundle). */
function fileFunctions(dir: string, acc: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    if (nome === 'node_modules' || nome === '__tests__') continue
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) fileFunctions(p, acc)
    else if (nome.endsWith('.ts') && !nome.endsWith('.test.ts')) acc.push(p)
  }
  return acc
}

describe('FL-11 — la misura dell’egress è pronta, e resta una misura', () => {
  it('esiste, con il suo README e il suo wrangler.toml', () => {
    expect(existsSync(join(probe, 'src/index.ts')), 'manca il probe').toBe(true)
    expect(existsSync(join(probe, 'wrangler.toml')), 'manca il wrangler.toml del probe').toBe(true)
    expect(existsSync(join(probe, 'README.md')), 'manca il README: la misura non è riproducibile').toBe(true)
    expect(existsSync(join(probe, 'tsconfig.json')), 'manca il tsconfig: il probe non passa dal typecheck').toBe(true)
  })

  it('misura la guardia VERA, non una copia', () => {
    expect(sorgente).toContain("from '../../../functions/lib/blossom/ssrf'")
    expect(sorgente, 'il probe ha smesso di usare la guardia spedita').toContain('checkUrlSsrf')
    // E il report dice quando la guardia approva il nome: è il punto della misura.
    expect(sorgente).toContain("'guard-ok'")
  })

  it('copre le quattro categorie di indirizzo, con un controllo positivo', () => {
    for (const nome of ['127.0.0.1.nip.io', '10.0.0.1.nip.io', '169.254.169.254.nip.io', '192.168.1.1.nip.io']) {
      expect(sorgente, `il probe non prova più ${nome}`).toContain(nome)
    }
    // Il controllo positivo: senza, «tutti bloccati» non significa niente.
    expect(sorgente).toContain('const CONTROLLO =')
    // E il timeout dev'essere distinto dall'errore di policy: «non ha risposto»
    // e «la policy l'ha fermata» portano a due conclusioni diverse.
    expect(sorgente).toContain('timeout')
    expect(sorgente).toContain('error:')
  })

  it('non entra nel deploy del sito', () => {
    const citazioni = fileFunctions(join(radice, 'functions'))
      .filter((f) => readFileSync(f, 'utf8').includes('ssrf-probe'))
      .map((f) => f.replace(radice, ''))
    expect(citazioni, 'un file delle Pages Functions cita il probe: finirebbe nel bundle').toEqual([])
  })

  it('la lettura dell’esito è scritta, in tutti e tre i casi', () => {
    // I tre verdetti che evitano di leggere male il risultato: i nomi nel JSON,
    // e la loro lettura nel README.
    for (const slug of ['no-target', 'target-reachable', 'inconclusive']) {
      expect(readme, `il README non spiega il verdetto ${slug}`).toContain(slug)
      expect(sorgente, `il probe non produce più il verdetto ${slug}`).toContain(slug)
    }
    expect(readme).toContain('Non ha un bersaglio')
    expect(readme).toContain('Ha un bersaglio')
    // E dove va scritto il risultato: una misura che non finisce in un documento
    // non è una misura.
    expect(readme).toContain('security-problemi-reali-consolidato-2026-09-22.md')
  })

  // ── La lezione del primo giro (2026-09-23) ─────────────────────────────────
  //
  // La prima esecuzione ha restituito `HTTP 403` su TUTTI e quattro i bersagli,
  // loopback compreso, e il probe ha concluso `target-reachable` → Medium. Ma un
  // 403 da `10.0.0.1` e da `127.0.0.1`, dove non c'è nessun servizio in ascolto,
  // non può venire dalla destinazione: risponde qualcosa sul percorso. La regola
  // «qualunque status = raggiunto» leggeva una risposta di POLICY come una prova
  // di raggiungibilità, e avrebbe portato a irrigidire `/mirror` per un rischio
  // che la misura non aveva ancora dimostrato.
  //
  // La correzione non è un'euristica sui marcatori (`cf-ray`, `server`): è un
  // esperimento dentro l'esperimento — due bersagli DOVE NON C'È NIENTE. Se
  // rispondono, la risposta non viene dalla destinazione. Questi test tengono in
  // piedi le tre proprietà che rendono il secondo giro conclusivo.
  it('distingue una risposta della piattaforma da una della destinazione', () => {
    expect(sorgente, 'il probe non ha più i bersagli MORTI: un 403 da un host spento tornerebbe a valere come prova').toContain('MORTI')
    for (const nome of ['10.255.255.1.nip.io', '127.0.0.1.nip.io:9']) {
      expect(sorgente, `il probe non prova più il bersaglio morto ${nome}`).toContain(nome)
    }
    // La classificazione dev'essere un campo del report, non un ragionamento
    // nella testa di chi legge.
    expect(sorgente, 'il probe non classifica più la risposta di piattaforma').toContain('platform-responds')
    expect(sorgente, 'il probe non espone più la discriminante').toContain('discriminante')
    // E il README deve dire come si legge il campo nuovo, altrimenti non serve.
    expect(readme, 'il README non spiega la discriminante').toContain('platform-responds')
    expect(readme, 'il README non nomina i bersagli morti').toContain('bersagli morti')
    // Il corpo e i marcatori della risposta: senza, «chi ha risposto» resta
    // un'opinione. Il corpo di un 403 di policy è una pagina di errore, quello
    // di un servizio vero è un'altra cosa.
    expect(sorgente, 'il probe non registra più chi ha risposto').toContain('chi:')
    expect(sorgente, 'il probe non registra più il corpo della risposta').toContain('corpo:')
  })
})
