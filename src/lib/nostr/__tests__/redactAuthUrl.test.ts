// F-43: la redazione dell'auth_url NIP-46 sostituiva il segreto con sé stesso
// più un'ellissi. Il valore redatto finisce in debugStore.nip46Logs e da lì nel
// bottone "Copia log" di SettingsPanel — cioè proprio dove un utente lo incolla
// a qualcun altro. Il test guarda l'unica cosa che conta: il segreto non deve
// comparire nell'output.

import { describe, it, expect } from 'vitest'
import { redactAuthUrl } from '../remoteSigner'

const SEGRETO = 'abc123segretissimo'

describe('redactAuthUrl', () => {
  it('toglie il valore del segreto, non lo decora', () => {
    const out = redactAuthUrl(`https://bunker.example/auth?secret=${SEGRETO}`)
    expect(out).not.toContain(SEGRETO)
    expect(out).toContain('secret=…')
  })

  it('lo toglie anche quando non è il primo parametro', () => {
    const out = redactAuthUrl(`https://bunker.example/auth?id=42&secret=${SEGRETO}&x=1`)
    expect(out).not.toContain(SEGRETO)
    expect(out).toContain('&x=1')
  })

  it('regge il nome del parametro in maiuscolo e le occorrenze multiple', () => {
    const out = redactAuthUrl(`https://b.example/a?SECRET=${SEGRETO}&secret=${SEGRETO}`)
    expect(out).not.toContain(SEGRETO)
  })

  it('non tocca gli URL che un segreto non ce l\'hanno', () => {
    expect(redactAuthUrl('https://bunker.example/auth?id=42')).toBe('https://bunker.example/auth?id=42')
  })

  it('tronca a 80 caratteri: un log non è un posto per URL lunghi', () => {
    expect(redactAuthUrl('https://bunker.example/auth?x=' + 'y'.repeat(500)).length).toBe(80)
  })

  it('un segreto lungo non sopravvive al troncamento', () => {
    const lungo = 'z'.repeat(300)
    const out = redactAuthUrl(`https://bunker.example/auth?secret=${lungo}&t=1`)
    expect(out).not.toContain('zzzz')
  })
})
