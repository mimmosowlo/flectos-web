// Guardrail di igiene build sul sito Web.
//
// Fissa le regole che impediscono ai warning di build di rientrare in silenzio:
//  1. `vite.config.ts` mantiene `onwarn` strict (ogni warning del bundler fa fallire la build);
//  2. gli import TypeScript caricati dal config loader nativo di Vite 8
//     (`vite.config.ts`, `functions/lib/sitemap.ts`, `functions/lib/seo.ts`)
//     mantengono l'estensione `.ts` esplicita;
//  3. `src/store/atRestStore.ts` non reintroduce un `import()` dinamico verso
//     `atRestPolicy` (che causa `INEFFECTIVE_DYNAMIC_IMPORT` in Rolldown).

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

describe('igiene build Vite 8', () => {
  it('vite.config.ts fallisce su qualsiasi warning di Rollup/Rolldown (onwarn strict) tranne PLUGIN_TIMINGS', () => {
    const src = readFileSync('vite.config.ts', 'utf8')
    expect(src).toContain('onwarn(warning)')
    expect(src).toContain("if (warning.code === 'PLUGIN_TIMINGS') return")
    expect(src).toContain('throw new Error(`[vite build warning]')
  })

  it('gli import TS nella catena di vite.config.ts hanno estensione .ts esplicita', () => {
    const viteCfg = readFileSync('vite.config.ts', 'utf8')
    expect(viteCfg).toMatch(/from '\.\/functions\/lib\/sitemap\.ts'/)
    expect(viteCfg).toMatch(/from '\.\/src\/lib\/legal\/titolare\.ts'/)

    const sitemap = readFileSync('functions/lib/sitemap.ts', 'utf8')
    expect(sitemap).toMatch(/from '\.\/lingua\.ts'/)
    expect(sitemap).toMatch(/from '\.\/seo\.ts'/)

    const seo = readFileSync('functions/lib/seo.ts', 'utf8')
    expect(seo).toMatch(/from '\.\/lingua\.ts'/)
  })

  it('atRestStore non usa import() dinamico inefficace verso atRestPolicy', () => {
    const store = readFileSync('src/store/atRestStore.ts', 'utf8')
    expect(store).not.toMatch(/import\s*\(\s*['"][^'"]*atRestPolicy['"]\s*\)/)
  })
})
