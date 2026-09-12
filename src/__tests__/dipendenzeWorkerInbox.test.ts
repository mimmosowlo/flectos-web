// Il Worker inbox vive dentro il repo del sito ma ha un suo package.json, e i
// due sistemi di build lo trattano in modo diverso:
//
//  - GitHub Actions installa dentro workers/inbox → usa i pin del Worker;
//  - Cloudflare Workers Builds installa SOLO alla radice e poi bundla con
//    `npx wrangler versions upload -c workers/inbox/wrangler.toml` → esbuild
//    risolve le dipendenze dal node_modules del progetto PADRE.
//
// Quindi in produzione valgono le versioni della radice, non quelle del
// Worker. Finché i due elenchi divergono, i test girano contro una libreria e
// la produzione contro un'altra — e il 12/09 la divergenza ha proprio impedito
// il build: la radice era su @noble 2.x, il Worker chiedeva la 1.x con gli
// specifier senza estensione, che la 2.x non esporta più.
//
//   ✘ [ERROR] Could not resolve "@noble/curves/secp256k1"
//     The path "./secp256k1" is not exported by package "@noble/curves"
//
// Questi due test sono quello che se ne accorge prima di Cloudflare.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const RADICE = JSON.parse(readFileSync('package.json', 'utf8'))
const WORKER = JSON.parse(readFileSync('workers/inbox/package.json', 'utf8'))

/** Versione che la RADICE impone davvero: l'override vince sulla dependency. */
function versioneRadice(pkg: string): string | undefined {
  return RADICE.overrides?.[pkg] ?? RADICE.dependencies?.[pkg] ?? RADICE.devDependencies?.[pkg]
}

describe('dipendenze del Worker inbox', () => {
  const condivise = Object.keys(WORKER.dependencies ?? {}).filter((p) => versioneRadice(p) != null)

  it('ci sono dipendenze condivise da controllare', () => {
    expect(condivise.length).toBeGreaterThan(0)
  })

  it.each(condivise)('%s è pinnato come alla radice', (pkg) => {
    // Se qui fallisce: NON allentare il test. In produzione vincerà comunque la
    // radice, quindi allineare il Worker è l'unico modo di provare ciò che gira.
    expect(WORKER.dependencies[pkg]).toBe(versioneRadice(pkg))
  })
})

function sorgenti(dir: string): string[] {
  const out: string[] = []
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) out.push(...sorgenti(p))
    else if (/\.(ts|mjs)$/.test(nome)) out.push(p)
  }
  return out
}

describe('specifier delle sottorotte @noble', () => {
  // @noble 2.x espone le sottorotte SOLO con l'estensione: "./utils.js", non
  // "./utils". Un import senza estensione non fallisce al typecheck (TypeScript
  // risolve comunque i tipi), ma rompe esbuild in fase di bundle e node in fase
  // di test — cioè si scopre tardi e in due modi diversi.
  const files = [...sorgenti('workers/inbox/src'), ...sorgenti('workers/inbox/test')]

  it('ci sono file da controllare', () => {
    expect(files.length).toBeGreaterThan(3)
  })

  it('ogni sottorotta @noble importata ha estensione .js', () => {
    const violazioni: string[] = []
    for (const f of files) {
      readFileSync(f, 'utf8').split('\n').forEach((riga, i) => {
        const m = riga.match(/from '(@noble\/[^']+)'/)
        if (m && m[1].includes('/') && m[1].split('/').length > 2 && !m[1].endsWith('.js')) {
          violazioni.push(`${f}:${i + 1}: ${m[1]}`)
        }
      })
    }
    expect(violazioni.join('\n')).toBe('')
  })
})
