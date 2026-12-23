// Le soglie reminder sono per-tier: un mensile [7,1] non deve avvisare a 30gg.
// dueStage sceglie la soglia più urgente attraversata; buildReminderMessage
// resta agnostico al servizio ma corretto sul testo. Funzioni pure.
import { describe, it, expect } from 'vitest'
import { dueStage, buildReminderMessage } from '../reminders'

const DAY = 24 * 60 * 60

describe('dueStage', () => {
  const annual = [30, 7, 1]
  const monthly = [7, 1]

  it('oltre la soglia massima -> undefined (nessun reminder)', () => {
    expect(dueStage(40 * DAY, annual)).toBeUndefined()
    expect(dueStage(10 * DAY, monthly)).toBeUndefined()
  })
  it('sceglie la soglia più urgente attraversata', () => {
    expect(dueStage(20 * DAY, annual)).toBe(30)
    expect(dueStage(5 * DAY, annual)).toBe(7)
    expect(dueStage(12 * 60 * 60, annual)).toBe(1) // mezza giornata
  })
  it('mensile non ha la soglia 30 (partirebbe subito)', () => {
    expect(dueStage(20 * DAY, monthly)).toBeUndefined() // 20gg su un mensile: non ancora
    expect(dueStage(6 * DAY, monthly)).toBe(7)
  })
  it('confine incluso: esattamente a soglia', () => {
    expect(dueStage(7 * DAY, annual)).toBe(7)
  })
})

describe('buildReminderMessage', () => {
  it('1 giorno -> "domani"', () => {
    const m = buildReminderMessage('blossom', 1)
    expect(m).toContain('domani')
    expect(m).toContain('Blossom')
  })
  it('N giorni -> "tra N giorni" + label servizio', () => {
    expect(buildReminderMessage('inbox', 5)).toContain('tra 5 giorni')
    expect(buildReminderMessage('push', 3)).toContain('notifiche push')
  })
  it('include il link di rinnovo', () => {
    expect(buildReminderMessage('blossom', 2)).toContain('https://flectos.com')
  })
})
