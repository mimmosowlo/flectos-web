// FL-60 (audit 2026-09-21): la risposta del cron rimandava `reminders_error:
// String(e)`, cioè il testo dell'eccezione. È un endpoint autenticato, ma un
// messaggio d'errore può contenere frammenti di query, path o configurazione, e
// chi legge la risposta non ne ha bisogno per sapere che qualcosa è fallito:
// basta un codice. Il dettaglio resta nel log del Worker.
//
// Il controllo è una lettura del sorgente e non un invocazione dell'handler:
// montare `handleCron` richiederebbe di mockare mezza dozzina di moduli, e la
// proprietà da difendere è sintattica ("nessun testo d'eccezione in una
// risposta"). Stesso schema di `navigazioniLetterali.test.ts` sul web client.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const SORGENTE = readFileSync('functions/lib/cron.ts', 'utf8')

describe('cron, nessun testo di eccezione nelle risposte (FL-60)', () => {
  it('il corpo della risposta non interpola `String(e)`', () => {
    expect(SORGENTE).not.toMatch(/json\([\s\S]{0,400}?String\(e\)/)
  })

  it('il fallimento dei solleciti risponde con un codice', () => {
    expect(SORGENTE).toContain("reminders_error: 'reminders-failed'")
  })

  it('il dettaglio finisce nel log', () => {
    expect(SORGENTE).toMatch(/console\.error\([^)]*solleciti/)
  })
})
