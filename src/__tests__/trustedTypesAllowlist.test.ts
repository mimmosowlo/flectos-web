// FL-26 (audit 2026-09-21): l'allowlist dei nomi di policy Trusted Types.
//
// La CSP di produzione forza `require-trusted-types-for 'script'`, che rende
// obbligatorio un valore "trusted" sui sink di iniezione. Ma da sola non dice
// QUALI policy si possono creare: senza la direttiva `trusted-types`, l'allowlist
// dei nomi è aperta, quindi uno script iniettato può creare la PROPRIA policy —
// per esempio `createPolicy('evil', { createHTML: (s) => s })` — e passarla a
// `innerHTML`, aggirando del tutto l'enforcement. La difesa contro l'XSS non
// sarebbe aggirata "in parte": sarebbe spenta.
//
// `trusted-types default` restringe la creazione all'unico nome che l'app usa
// (`src/lib/trustedTypes.ts` crea la policy `'default'`). MDN: "createPolicy()
// will throw an exception if it is passed a name which was not listed in
// `trusted-types`".
//
// Perché un test sul sorgente e non sul comportamento: la proprietà da custodire
// è di CONFIGURAZIONE (una riga in `public/_headers` che l'app non legge a
// runtime) e la si può verificare solo leggendo il file. È lo stesso schema di
// `navigazioniLetterali.test.ts` e `difeseProfondita.test.ts`.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const HEADERS = 'public/_headers'

/** La riga della CSP, per non far combaciare per caso altre direttive. */
function csp(): string {
  const riga = readFileSync(HEADERS, 'utf8').split('\n').find((r) => r.includes('Content-Security-Policy:'))
  if (!riga) throw new Error('CSP non trovata in public/_headers')
  return riga
}

/** Le direttive della CSP, come mappa nome → valore. */
function direttive(): Map<string, string> {
  return new Map(
    csp().replace(/^.*Content-Security-Policy:\s*/, '').split(';').map((d) => {
      const [nome, ...resto] = d.trim().split(/\s+/)
      return [nome, resto.join(' ')]
    }),
  )
}

function tsFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === '__tests__') continue
      out.push(...tsFiles(p))
    } else if (/\.tsx?$/.test(name)) {
      out.push(p)
    }
  }
  return out
}

describe('allowlist dei nomi di policy Trusted Types (FL-26)', () => {
  it('l\'enforcement e\' attivo', () => {
    expect(direttive().get('require-trusted-types-for')).toBe("'script'")
  })

  it('i nomi di policy creabili sono elencati: senza, la direttiva e\' aggirabile', () => {
    // Pre-fix questa fallisce: la direttiva `trusted-types` non c'era, quindi
    // l'allowlist era aperta e uno script iniettato poteva creare la sua policy.
    expect(direttive().has('trusted-types')).toBe(true)
  })

  it('l\'allowlist NON contiene `*` ne\' `allow-duplicates`', () => {
    // `*` riaprirebbe esattamente il buco che la direttiva chiude;
    // `allow-duplicates` è inutile qui e allenta la regola.
    const valore = direttive().get('trusted-types') ?? ''
    expect(valore).not.toContain('*')
    expect(valore).not.toContain('allow-duplicates')
    expect(valore).not.toBe("'none'")
  })

  it('ogni nome di policy che l\'app crea e\' in allowlist', () => {
    // La proprieta' vera: l'allowlist non deve essere piu' stretta di cio' che
    // l'app fa, altrimenti l'app si rompe alla creazione del worker (e il
    // commento in trustedTypes.ts lo dice: senza policy `default` l'app crasha).
    const create = new Set<string>()
    for (const f of tsFiles('src')) {
      for (const m of readFileSync(f, 'utf8').matchAll(/createPolicy\(\s*'([^']+)'/g)) create.add(m[1])
    }
    expect([...create].sort()).toEqual(['default'])
    for (const nome of create) expect(direttive().get('trusted-types')).toContain(nome)
  })
})
