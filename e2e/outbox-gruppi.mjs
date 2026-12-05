// Coda di uscita dei GRUPPI sul web (audit 2026-12-05, W-UX-3), su browser vero.
//
// Prima un messaggio di gruppo che nessun relay accettava compariva come
// inviato. Qui i relay vengono resi "sordi" alle pubblicazioni (rispondono
// OK=false a ogni EVENT di messaggio) e poi tornano normali: il messaggio deve
// risultare "non inviato" e il Riprova deve farlo partire.
//
// Uso: node e2e/outbox-gruppi.mjs   (BASE=http://localhost:5173 per il dev server)

import { newIdentity, openSession, reloadSession, launch, ok, summary } from './harness.mjs'
import * as UI from './azioni.mjs'

const tag = () => Date.now().toString().slice(-6)
let blocca = false

/** Proxy delle WebSocket verso i relay: con `blocca` i messaggi di gruppo vengono rifiutati. */
async function relaySordi(ctx) {
  await ctx.routeWebSocket(/^wss?:\/\//, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((m) => {
      if (blocca && typeof m === 'string') {
        try {
          const msg = JSON.parse(m)
          if (msg[0] === 'EVENT' && (msg[1]?.kind === 1059 || msg[1]?.kind === 1060)) {
            ws.send(JSON.stringify(['OK', msg[1].id, false, 'blocked: test']))
            return
          }
        } catch { /* non JSON: passa */ }
      }
      server.send(m)
    })
    server.onMessage((m) => ws.send(m))
  })
}

async function prova(browser, tipo) {
  console.log(`\n\x1b[1mGRUPPO ${tipo.toUpperCase()}\x1b[0m`)
  blocca = false
  const A = newIdentity('A'), B = newIdentity('B')
  const s = await openSession(browser, A, { locale: 'it', onContext: relaySordi })
  const nome = `Out${tag()}`
  const err = await UI.createGroup(s.page, { name: nome, members: [B.npub], type: tipo === 'piccolo' ? 'Piccolo (≤10)' : 'Grande (>10)' })
  if (!ok('gruppo creato', err === null, err || '')) { await s.ctx.close(); return }
  await UI.apri(s.page, nome)

  blocca = true
  const testo = `non-parte-${tag()}`
  await s.page.locator(UI.MSG_INPUT).fill(testo)
  await s.page.keyboard.press('Enter')
  const riprova = s.page.getByRole('button', { name: /riprova/i }).last()
  ok('con i relay che rifiutano, il messaggio risulta "non inviato"', await riprova.waitFor({ timeout: 30000 }).then(() => true).catch(() => false))

  blocca = false
  await riprova.click().catch(() => {})
  const sparito = await s.page.getByRole('button', { name: /riprova/i }).count().then(async (n) => {
    for (let i = 0; i < 20 && n > 0; i++) { await s.page.waitForTimeout(1000); n = await s.page.getByRole('button', { name: /riprova/i }).count() }
    return n === 0
  })
  ok('con i relay tornati, Riprova lo fa partire', sparito)
  ok('il messaggio resta uno solo', (await UI.conta(s.page, testo)) === 1, `${await UI.conta(s.page, testo)} copie`)

  // Dopo un ricaricamento la coda in memoria non c'è più e Riprova rifà il
  // messaggio da capo. Se anche il nuovo invio fallisce, il messaggio NON deve
  // sparire (prima veniva cancellato prima di sapere se il nuovo esisteva).
  blocca = true
  const dopo = `dopo-reload-${tag()}`
  await s.page.locator(UI.MSG_INPUT).fill(dopo)
  await s.page.keyboard.press('Enter')
  await s.page.getByRole('button', { name: /riprova/i }).last().waitFor({ timeout: 30000 }).catch(() => {})
  await reloadSession(s)
  await UI.apri(s.page, nome)
  const riprova2 = s.page.getByRole('button', { name: /riprova/i }).last()
  ok('dopo il ricaricamento il messaggio è ancora "non inviato"', await riprova2.waitFor({ timeout: 30000 }).then(() => true).catch(() => false))
  // Doppio tocco: deve partire una volta sola.
  await riprova2.dblclick().catch(() => {})
  await s.page.waitForTimeout(8000)
  ok('Riprova fallito dopo il ricaricamento: il messaggio resta', (await UI.conta(s.page, dopo)) === 1, `${await UI.conta(s.page, dopo)} copie`)
  blocca = false
  await s.page.getByRole('button', { name: /riprova/i }).last().click().catch(() => {})
  let rimasti = 1
  for (let i = 0; i < 20 && rimasti > 0; i++) { await s.page.waitForTimeout(1000); rimasti = await s.page.getByRole('button', { name: /riprova/i }).count() }
  ok('poi con i relay tornati parte', rimasti === 0)
  ok('e resta uno solo', (await UI.conta(s.page, dopo)) === 1, `${await UI.conta(s.page, dopo)} copie`)
  await s.ctx.close()
}

const browser = await launch()
await prova(browser, 'piccolo')
await prova(browser, 'grande')
await browser.close()
process.exit(summary() ? 0 : 1)
