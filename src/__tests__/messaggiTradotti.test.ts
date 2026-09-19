// Rete 5: nessun componente torna a salvare una FRASE TRADOTTA nello stato.
//
// Il difetto che questa guardia previene è descritto in `src/i18n/messaggio.ts`:
// `setError(t('x'))` salva la frase già tradotta, e quella frase non cambia più.
// L'utente cambia lingua e l'errore a schermo resta in quella di prima — proprio
// nel momento in cui un errore c'è e la lingua la si cambia per capirlo.
//
// L'astrazione (`useMessaggio` + i descrittori) rende l'invariante strutturale
// per chi la usa. Questa guardia copre chi NON la usa: un componente nuovo, o
// uno vecchio che qualcuno modifica tornando alla forma di prima. Senza,
// «ricordarsi di usare il hook» è di nuovo una disciplina, e le discipline non
// reggono su decine di file.
//
// Stesso schema di `stringheItaliane.test.ts`: si legge il sorgente come testo,
// perché la proprietà da controllare è sintattica; e il rilevatore si mette alla
// prova con dei casi, perché un guardiano che non si sa rompere non dimostra
// niente.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const SRC = 'src'

/**
 * I nomi che indicano un messaggio per l'utente.
 *
 * Il criterio è il NOME e non il tipo perché la guardia deve vedere anche i file
 * che non usano ancora il hook: sono quelli che il difetto lo introducono.
 * `setStatus` è nell'elenco di proposito: uno stato con un nome così, se riceve
 * `t(...)`, sta salvando una frase tradotta.
 */
const NOME_DI_MESSAGGIO =
  /^set[A-Za-z0-9_]*(Error|Errors|Note|Notice|NoticeErr|Esito|Avviso|Status|Msg|Message|Messages|Perche|Feedback)$/

/**
 * I nomi che dichiarano un messaggio, qualunque sia la forma.
 *
 * `useMessaggio()` è la forma nuova; `useState<(string|TranslationKey)?|null>` è
 * quella vecchia, e resta qui perché un file non ancora convertito deve restare
 * sorvegliato sul suo setter.
 */
const DICHIARAZIONE = /const \[(\w+),\s*(set\w+)\]\s*=\s*useMessaggio\(\)/g

/** Il testo della riga `i` (1-based), per il messaggio d'errore. */
function rigaDi(testo: string, indice: number): number {
  let riga = 1
  for (let i = 0; i < indice && i < testo.length; i++) if (testo[i] === '\n') riga++
  return riga
}

/**
 * Gli argomenti delle chiamate a `nome` nel testo, con la riga.
 *
 * Il conteggio delle parentesi rispetta le stringhe, altrimenti un `)` dentro
 * una stringa (`'errore (403)'`) chiuderebbe la chiamata in anticipo e
 * l'argomento risulterebbe troncato — cioè il difetto potrebbe nascondersi
 * proprio dopo la parentesi.
 */
export function argomentiDi(testo: string, nome: string): { riga: number; arg: string }[] {
  const out: { riga: number; arg: string }[] = []
  const apre = new RegExp(`\\b${nome}\\s*\\(`, 'g')
  for (const m of testo.matchAll(apre)) {
    const inizio = m.index + m[0].length - 1
    let prof = 0
    let i = inizio
    let chiuso = -1
    while (i < testo.length) {
      const c = testo[i]
      if (c === '(') prof++
      else if (c === ')') {
        prof--
        if (prof === 0) {
          chiuso = i
          break
        }
      } else if (c === "'" || c === '"' || c === '`') {
        const apice = c
        i++
        while (i < testo.length && testo[i] !== apice) {
          if (testo[i] === '\\') i++
          i++
        }
      }
      i++
    }
    if (chiuso > 0) out.push({ riga: rigaDi(testo, m.index), arg: testo.slice(inizio + 1, chiuso) })
  }
  return out
}

/**
 * Vero se l'argomento calcola una frase tradotta.
 *
 * Basta la presenza di `t(`: qualunque cosa produca, la produce ORA e la
 * congela. Vale anche quando la `t()` non è l'argomento intero ma una sua parte
 * (`cond ? t('a') : t('b')`, `parts.push(t('x'))`): in tutti i casi il valore
 * che finisce nello stato contiene una frase già risolta.
 */
export function contieneTraduzione(arg: string): boolean {
  return /(^|[^\w$])t\(/.test(arg)
}

/** Tutti i file `.tsx` sotto `src`, esclusi i test. */
function fileTsx(dir: string, acc: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) {
      if (nome === '__tests__') continue
      fileTsx(p, acc)
    } else if (nome.endsWith('.tsx')) {
      acc.push(p)
    }
  }
  return acc
}

/** I setter che in un file sono dichiarati come messaggi, in qualunque forma. */
function setterDiMessaggio(testo: string): Set<string> {
  const out = new Set<string>()
  for (const m of testo.matchAll(DICHIARAZIONE)) out.add(m[2])
  // Le dichiarazioni vecchie: `const [x, setX] = useState<string | null>(null)`,
  // `useState('')`, `useState<TranslationKey | null>(null)`.
  for (const m of testo.matchAll(/const \[(\w+),\s*(set\w+)\]\s*=\s*useState(?:<[^>]*>)?\([^)]*\)/g)) {
    if (NOME_DI_MESSAGGIO.test(m[2])) out.add(m[2])
  }
  return out
}

const file = fileTsx(SRC)

describe('nessuna frase tradotta salvata nello stato', () => {
  it('ci sono file da controllare', () => {
    expect(file.length).toBeGreaterThan(50)
  })

  it('nessun setter di messaggio riceve una `t(...)`', () => {
    const violazioni: string[] = []
    for (const f of file) {
      const rel = relative(SRC, f).split(sep).join('/')
      const testo = readFileSync(f, 'utf8')
      const setter = setterDiMessaggio(testo)
      for (const nome of setter) {
        for (const { riga, arg } of argomentiDi(testo, nome)) {
          if (arg.includes('t(') && contieneTraduzione(arg)) {
            violazioni.push(`src/${rel}:${riga}: ${nome}(${arg.trim().split('\n')[0].slice(0, 70)}…)`)
          }
        }
      }
    }
    expect(violazioni.join('\n')).toBe('')
  })

  it('l’astrazione non è scavalcata: chi ha un messaggio usa `useMessaggio()`', () => {
    // Un file che dichiara un setter di messaggio con `useState` non è vietato
    // (ce ne sono di legittimi, con tipi propri), ma il suo setter resta
    // sorvegliato dal test sopra. Qui si controlla solo che l'astrazione esista
    // e sia usata: se `useMessaggio` sparisse dal progetto, la guardia sopra
    // resterebbe verde controllando il nulla.
    const usi = file.filter((f) => readFileSync(f, 'utf8').includes('useMessaggio()'))
    expect(usi.length).toBeGreaterThan(10)
  })
})

// ── Il rilevatore messo alla prova ──────────────────────────────────────────
// Se il rilevatore smettesse di vedere la `t(`, il test sopra resterebbe verde
// per il motivo sbagliato. Questi casi sono ciò che lo impedisce.
describe('il rilevatore di frasi tradotte si sa rompere', () => {
  it.each([
    "t('chat.error.notSent')",
    "t('drive.kept', { name: entry.name })",
    "cond ? t('a') : t('b')",
    'e instanceof Error ? e.message : t("chat.error.retryFailed")',
    "parts.push(t('drive.uploaded', { count: r.uploaded }))",
  ])('riconosce come traduzione: %s', (arg) => {
    expect(contieneTraduzione(arg)).toBe(true)
  })

  it.each([
    "{ chiave: 'chat.error.notSent' }",
    "{ testo: e.message }",
    'daErrore(e, \'chat.error.notSent\')',
    '{ parti: [{ chiave: \'a\' }, { testo: r.error }] }',
    'null',
    "res.reason === 'nip05_not_found' ? { chiave: 'a' } : { chiave: 'b' }",
  ])('lascia passare un descrittore: %s', (arg) => {
    expect(contieneTraduzione(arg)).toBe(false)
  })

  it('non si fa ingannare da una funzione che si chiama `t` in mezzo alla parola', () => {
    // `format(` e `split(` contengono una `t` seguita da `(`, ma non sono `t(`.
    expect(contieneTraduzione('format(x)')).toBe(false)
    expect(contieneTraduzione('obj.split(y)')).toBe(false)
    expect(contieneTraduzione('fmt(1)')).toBe(false)
    // Il contrario: un metodo `t(` su un oggetto è comunque una traduzione.
    expect(contieneTraduzione("i18n.t('x')")).toBe(true)
  })

  it('estrae l’argomento intero, anche su più righe', () => {
    const src = "setError(\n  cond\n    ? t('a')\n    : t('b')\n)"
    const [{ arg }] = argomentiDi(src, 'setError')
    expect(arg).toContain("t('a')")
    expect(arg).toContain("t('b')")
  })

  it('non si fa chiudere da una parentesi dentro una stringa', () => {
    // Senza lo stato delle stringhe, l'argomento si troncherebbe a «errore (403»
    // e il difetto potrebbe nascondersi subito dopo.
    const src = "setError(t('a') + 'errore (403)' + t('b'))"
    const [{ arg }] = argomentiDi(src, 'setError')
    expect(arg).toContain("t('b')")
  })

  it('riconosce un setter di messaggio dal nome', () => {
    expect(setterDiMessaggio("const [e, setError] = useState('')").has('setError')).toBe(true)
    expect(setterDiMessaggio('const [n, setNote] = useMessaggio()').has('setNote')).toBe(true)
    expect(setterDiMessaggio("const [x, setInput] = useState('')").has('setInput')).toBe(false)
    expect(setterDiMessaggio('const [b, setBusy] = useState(false)').has('setBusy')).toBe(false)
  })
})
