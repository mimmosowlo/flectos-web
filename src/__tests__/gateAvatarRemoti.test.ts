// FL-32 (audit 2026-09-21): il gate privacy degli avatar remoti.
//
// `picture` (gruppo o profilo) è un URL scelto da TERZI: caricarlo dice a quell'host
// il tuo IP, che sei online e quando hai aperto la schermata. La difesa è
// `showExternalAvatars` (default OFF) più `referrerPolicy="no-referrer"`, e vive in
// due componenti soli (`GroupAvatar`, `Avatar`).
//
// Perché un guardiano: la condizione era ripetuta a mano in cinque posti e in uno
// (SearchPanel) mancava; poi è ricomparsa in un sesto (`GroupPicturePicker`), dove
// c'era un `<img src={picture}>` nudo. Un invariante che dipende dal fatto che
// qualcuno si ricordi di scrivere due righe, prima o poi cade di nuovo. Qui la
// proprietà è sintattica — "nessun `<img>` con una foto remota fuori dai componenti
// che applicano il gate" — quindi si controlla il sorgente, come fanno
// `navigazioniLetterali.test.ts` e `stringheItaliane.test.ts`.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SRC = 'src'

function tsxFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === '__tests__') continue
      out.push(...tsxFiles(p))
    } else if (name.endsWith('.tsx')) {
      out.push(p)
    }
  }
  return out
}

/** Il file applica il gate? */
const HA_GATE = /showExternalAvatars/

/** Identificatori che portano una foto REMOTA. `logoSvg` e `qr` sono locali. */
const SRC_REMOTO = /\bsrc=\{[^}]*\b(picture|avatar|profile)\w*/i

describe('gate degli avatar remoti (FL-32)', () => {
  const files = tsxFiles(SRC)

  it('nessun <img> o backgroundImage url() con una foto remota fuori dai componenti che applicano il gate', () => {
    const colpevoli: string[] = []
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      // Blocchi <img ... />, anche su più righe.
      for (const m of src.matchAll(/<img\b[\s\S]{0,300}?\/>/g)) {
        if (SRC_REMOTO.test(m[0]) && !HA_GATE.test(src)) {
          colpevoli.push(`${f}: ${m[0].split('\n')[0].trim().slice(0, 80)}`)
        }
      }
      // CSS backgroundImage: url(...) con picture/banner/avatar/profile.
      for (const m of src.matchAll(/backgroundImage\s*:\s*[`'"][^`'"]*\b(picture|banner|avatar|profile)\w*/gi)) {
        if (!HA_GATE.test(src)) {
          colpevoli.push(`${f}: ${m[0].slice(0, 80)}`)
        }
      }
    }
    expect(colpevoli).toEqual([])
  })

  it('i due componenti che rendono foto remote hanno il gate E il no-referrer', () => {
    for (const f of ['src/components/ui/GroupAvatar.tsx', 'src/components/ui/Avatar.tsx']) {
      const src = readFileSync(f, 'utf8')
      expect(src, `${f} senza showExternalAvatars`).toMatch(HA_GATE)
      expect(src, `${f} senza referrerPolicy`).toMatch(/referrerPolicy="no-referrer"/)
    }
  })

  it('il selettore della foto di gruppo usa GroupAvatar (non un <img> suo)', () => {
    const src = readFileSync('src/components/ui/GroupPicturePicker.tsx', 'utf8')
    expect(src).toContain('GroupAvatar')
    expect(src).not.toMatch(/<img\b/)
  })
})
