// Guardiano del contrasto dei testi (WCAG AA, 4.5:1 per il testo normale).
//
// Alcune classi grigie sono troppo chiare per il TESTO sul loro sfondo:
//   - tema chiaro: `text-gray-400` su bianco = 2.5:1
//   - tema scuro:  `dark:text-gray-600` su nero = 2.8:1, `dark:text-gray-500` = 4.1:1
// Restano lecite per le ICONE decorative e per gli stati disabilitati, dove
// WCAG ammette un contrasto piu' basso. Questo test trova gli elementi JSX che
// usano una di quelle classi e contengono testo (non solo <Icon>/<svg>), e
// fallisce se ce n'e' uno fuori dall'elenco delle eccezioni motivate.
//
// Al posto di quelle classi, per il testo: `text-gray-500` (4.8:1) in chiaro,
// `dark:text-gray-400` (7.9:1) in scuro.

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { findLowContrastGradientCta, findLowContrastText, tsxFiles, type Uso } from './contrastoAnalisi'

const ROOT = join(__dirname, '..')

/**
 * Eccezioni motivate: `file:riga` -> perche'. Restano poche e scritte: un
 * testo che deve sembrare spento perche' DISABILITATO o puramente decorativo.
 */
const ECCEZIONI: Record<string, string> = {
  // Sfondo SEMPRE scuro, in entrambi i temi: qui gray-400 e' chiaro su scuro
  // (circa 7:1), e scurirlo a gray-500 abbasserebbe il contrasto.
  'components/ui/UpdateBanner.tsx:26': 'banner su bg-amoled-surface fisso',
}

function allUses(): Uso[] {
  return tsxFiles(ROOT).flatMap((f) => findLowContrastText(readFileSync(f, 'utf8'), relative(ROOT, f)))
}

describe('contrasto dei testi', () => {
  it('nessun testo usa una classe grigia sotto 4.5:1 fuori dalle eccezioni motivate', () => {
    const violazioni = allUses()
      .filter((u) => !ECCEZIONI[`${u.file}:${u.line}`])
      .map((u) => `${u.file}:${u.line} <${u.tag}> ${u.classe}`)
    expect(violazioni).toEqual([])
  })

  it('ogni eccezione punta ancora a un uso reale (niente eccezioni orfane)', () => {
    const presenti = new Set(allUses().map((u) => `${u.file}:${u.line}`))
    expect(Object.keys(ECCEZIONI).filter((k) => !presenti.has(k))).toEqual([])
  })

  it('il riconoscitore distingue testo da icone', () => {
    const src = [
      '<p className="text-gray-400">{t("x")}</p>',
      '<button className="text-gray-400"><Icon name="close" className="w-4 h-4" /></button>',
      '<span className="hover:text-gray-400">ciao</span>',
      '<input className="text-gray-400" />',
      '<div className="text-gray-900 dark:text-gray-600"><span>{n}</span></div>',
      '<Icon name="x" className="text-gray-400" />',
      '<span aria-hidden="true" className="text-gray-400">/</span>',
    ].join('\n')
    expect(findLowContrastText(src, 'f').map((u) => `${u.line}:${u.tag}:${u.classe}`)).toEqual([
      '1:p:text-gray-400',
      '4:input:text-gray-400',
      '5:div:dark:text-gray-600',
    ])
  })

  it('nessuna CTA con gradiente scende sotto WCAG AA 4.5:1 (UX-16)', () => {
    const violazioni = tsxFiles(ROOT)
      .flatMap((f) => findLowContrastGradientCta(readFileSync(f, 'utf8'), relative(ROOT, f)))
      .map((v) => `${v.file}:${v.line} ${v.text}`)
    expect(violazioni).toEqual([])
  })
})
