// Un `<Trans>` deve ricevere le variabili che la sua frase si aspetta.
//
// Il difetto che questo test esiste per prendere, trovato verificando dal vivo la
// registrazione NIP-05 in inglese: la frase a schermo era
//
//   «Choose the name for your @{domain} identity.»
//
// Il dizionario era giusto (`'… [[@{domain}]] …'`), il componente no: rendeva
// `<Trans k="nip05.chooseName" code={Mono} />` senza `vars`, quindi
// l'interpolazione non aveva niente da sostituire e `{domain}` restava
// letterale dentro il frammento monospace.
//
// Perché nessun'altra rete l'aveva preso:
//
//  - il compilatore non può: la chiave esiste, il tipo è giusto, il segnaposto
//    è dentro una stringa;
//  - il test di parità dei dizionari non può: le due lingue hanno lo STESSO
//    segnaposto, ed è quello il punto — la parità è rispettata;
//  - l'avviso di sviluppo di `interpolate` lo segnala, ma solo in `import.meta.env.DEV`
//    e solo se qualcuno guarda la console in quel momento;
//  - la verifica e2e sulle pagine pubbliche guardava `/nip05` da NON
//    autenticato, dove la frase non compare: quel ramo della pagina chiede di
//    accedere e basta.
//
// Restava una stringa visibile solo a chi si registra un nome, in una lingua che
// non è quella di chi sviluppa. Il test lo rende impossibile.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { en } from '../locales/en'

/** I file .tsx sotto `src`, esclusi i test. */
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

/**
 * Toglie i commenti, conservando la lunghezza e gli a-capo.
 *
 * Senza, la documentazione di `Trans.tsx` — che contiene un `<Trans k="…"
 * components={…} />` di esempio dentro un commento — verrebbe letta come un uso
 * reale e segnalata per una chiave che non esiste nei dizionari.
 */
function senzaCommenti(src: string): string {
  const out: string[] = []
  let i = 0
  let apice: string | null = null
  while (i < src.length) {
    const c = src[i]
    if (apice) {
      out.push(c)
      if (c === '\\') {
        out.push(src[i + 1] ?? '')
        i += 2
        continue
      }
      if (c === apice) apice = null
      i++
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      apice = c
      out.push(c)
      i++
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') {
        out.push(' ')
        i++
      }
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        out.push(src[i] === '\n' ? '\n' : ' ')
        i++
      }
      out.push(' ', ' ')
      i += 2
      continue
    }
    out.push(c)
    i++
  }
  return out.join('')
}

/** I segnaposto `{nome}` di una voce di dizionario. */
function segnapostoDi(chiave: string): string[] {
  const valore = (en as Record<string, unknown>)[chiave]
  const testi =
    typeof valore === 'string'
      ? [valore]
      : valore && typeof valore === 'object'
        ? Object.values(valore as Record<string, string>)
        : []
  const trovati = new Set<string>()
  for (const testo of testi) for (const m of testo.matchAll(/\{(\w+)\}/g)) trovati.add(m[1])
  return [...trovati].sort()
}

export interface UsoTrans {
  file: string
  riga: number
  chiave: string
  haVars: boolean
}

/** Ogni `<Trans>` del progetto, con la sua chiave e se passa `vars`. */
export function usiTrans(): UsoTrans[] {
  const usi: UsoTrans[] = []
  for (const f of fileTsx('src')) {
    const testo = senzaCommenti(readFileSync(f, 'utf8'))
    for (const m of testo.matchAll(/<Trans\b([\s\S]*?)(?:\/>|>)/g)) {
      const corpo = m[1]
      const chiave = /k="([^"]+)"/.exec(corpo)?.[1]
      if (!chiave) continue
      usi.push({
        file: f.split('\\').join('/'),
        riga: testo.slice(0, m.index).split('\n').length,
        chiave,
        haVars: /\bvars=/.test(corpo),
      })
    }
  }
  return usi
}

describe('ogni <Trans> riceve le variabili della sua frase', () => {
  const usi = usiTrans()

  it('ci sono <Trans> da controllare', () => {
    // Guardia sul guardiano: se il riconoscimento smettesse di funzionare,
    // l'elenco sarebbe vuoto e il test sotto passerebbe senza verificare niente.
    expect(usi.length).toBeGreaterThan(8)
  })

  it('nessuna frase con segnaposto è resa senza `vars`', () => {
    const mancanti = usi
      .filter((u) => !u.haVars && segnapostoDi(u.chiave).length > 0)
      .map((u) => `${u.file}:${u.riga} → ${u.chiave} (segnaposto ${segnapostoDi(u.chiave).join(',')})`)
    expect(mancanti.join('\n')).toBe('')
  })

  it('ogni chiave usata esiste nei dizionari', () => {
    const ignote = usi
      .filter((u) => !(u.chiave in (en as Record<string, unknown>)))
      .map((u) => `${u.file}:${u.riga} → ${u.chiave}`)
    expect(ignote.join('\n')).toBe('')
  })

  // Il rilevatore messo alla prova: senza questi casi, un `senzaCommenti` che
  // mangiasse tutto renderebbe il test verde per il motivo sbagliato.
  it('vede un <Trans> senza vars e uno con vars', () => {
    const finti: UsoTrans[] = [
      { file: 'x.tsx', riga: 1, chiave: 'nip05.chooseName', haVars: false },
      { file: 'x.tsx', riga: 2, chiave: 'nip05.chooseName', haVars: true },
    ]
    const mancanti = finti.filter((u) => !u.haVars && segnapostoDi(u.chiave).length > 0)
    expect(mancanti).toHaveLength(1)
  })

  it('la chiave del difetto reale ha davvero un segnaposto', () => {
    // `nip05.chooseName` è il caso che ha motivato questo file: se un giorno
    // perdesse il segnaposto, il test smetterebbe di sorvegliare senza dirlo.
    expect(segnapostoDi('nip05.chooseName')).toEqual(['domain'])
  })
})
