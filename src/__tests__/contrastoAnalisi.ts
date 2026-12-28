// Analisi statica del contrasto dei testi: condivisa fra il test
// (contrastoTesti.test.ts) e chi deve correggere le occorrenze.
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Classi troppo chiare per il testo, cercate come token interi senza varianti (hover:, disabled:, ...). */
export const LOW_CONTRAST = ['text-gray-400', 'dark:text-gray-600', 'dark:text-gray-500'] as const

export interface Uso { file: string; line: number; tag: string; classe: string; start: number; end: number }

export function tsxFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (name !== '__tests__') out.push(...tsxFiles(p)) } else if (p.endsWith('.tsx')) out.push(p)
  }
  return out
}

/** Indice della fine del tag di apertura che inizia in `start` (salta le parentesi graffe). */
function endOfOpeningTag(src: string, start: number): number {
  let depth = 0
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return i
  }
  return -1
}

/** Contenuto fra il tag di apertura e la sua chiusura (stesso nome, contando l'annidamento). */
function innerContent(src: string, tag: string, afterOpen: number): string {
  const open = new RegExp(`<${tag}(?=[\\s>/])`, 'g')
  const close = new RegExp(`</${tag}\\s*>`, 'g')
  let depth = 1
  let i = afterOpen
  while (depth > 0) {
    open.lastIndex = i; close.lastIndex = i
    const o = open.exec(src); const c = close.exec(src)
    if (!c) return src.slice(afterOpen)
    if (o && o.index < c.index) {
      const e = endOfOpeningTag(src, o.index)
      if (e !== -1 && src[e - 1] !== '/') depth++
      i = e === -1 ? o.index + 1 : e + 1
    } else {
      depth--
      if (depth === 0) return src.slice(afterOpen, c.index)
      i = c.index + c[0].length
    }
  }
  return ''
}

/** True se il contenuto mostra testo: qualcosa oltre a icone e spazi. */
function hasText(inner: string): boolean {
  const senzaIcone = inner
    .replace(/<Icon\b[^>]*\/>/g, '')
    .replace(/<svg\b[\s\S]*?<\/svg>/g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  return senzaIcone.trim().length > 0
}

export function findLowContrastText(src: string, file: string): Uso[] {
  const found: Uso[] = []
  const tagRe = /<([A-Za-z][\w.]*)(?=[\s>/])/g
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(src))) {
    const tag = m[1]
    const end = endOfOpeningTag(src, m.index)
    if (end === -1) continue
    const opening = src.slice(m.index, end + 1)
    const cls = /className=(\{[\s\S]*\}|"[^"]*"|'[^']*')/.exec(opening)?.[1]
    if (!cls) continue
    const classe = LOW_CONTRAST.find((c) => new RegExp(`(^|[\\s"'\`{(])${c.replace(':', '\\:')}(?=[\\s"'\`}),]|$)`).test(cls))
    if (!classe) continue
    if (tag === 'Icon' || tag === 'svg' || tag === 'path') continue
    // aria-hidden = decorativo per scelta (es. il separatore '/' di una breadcrumb).
    if (/aria-hidden(=\{?["']?true|[\s>/])/.test(opening)) continue
    const selfClosing = opening.endsWith('/>')
    const isField = tag === 'input' || tag === 'textarea' || tag === 'select'
    const text = isField || (!selfClosing && hasText(innerContent(src, tag, end + 1)))
    if (!text) continue
    found.push({ file, line: src.slice(0, m.index).split('\n').length, tag, classe, start: m.index, end: end + 1 })
  }
  return found
}

export interface GradientCtaViolation { file: string; line: number; text: string }

/**
 * Rileva gradienti `from-primary-light to-purple-500` usati con testo bianco o
 * `dark:text-amoled-bg` (UX-16): scendono a 3.96:1 in chiaro e 3.69:1 in scuro,
 * sotto la soglia WCAG AA 4.5:1.
 * Gli elementi puramente decorativi senza testo (barra progresso, dot legenda,
 * track toggle) restano ammessi.
 */
export function findLowContrastGradientCta(src: string, file: string): GradientCtaViolation[] {
  const out: GradientCtaViolation[] = []
  const lines = src.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.includes('from-primary-light') || !line.includes('to-purple-500')) continue
    const windowText = `${line} ${lines[i + 1] ?? ''}`
    if (/\btext-white\b|\bdark:text-amoled-bg\b/.test(windowText)) {
      out.push({ file, line: i + 1, text: line.trim() })
    }
  }
  return out
}

