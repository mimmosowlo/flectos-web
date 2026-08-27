// Harness E2E su browser reale contro il sito LIVE (o un base URL a scelta).
//
// Esiste perché le verifiche funzionali erano delegate ad agenti esterni, che
// tornavano con risultati contraddittori fra loro e a cui bisognava consegnare
// delle nsec. Qui le identità sono usa-e-getta, generate a ogni run e stampate
// solo se serve indagare.
//
// Uso:  node e2e/harness.mjs [nome-test]
//       BASE=https://flectos.com HEADED=1 node e2e/harness.mjs
//
// I browser di Playwright vanno installati una volta: npx playwright install chromium

import { chromium } from 'playwright'
import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'

export const BASE = process.env.BASE || 'https://flectos.com'
const HEADED = process.env.HEADED === '1'

let passed = 0
let failed = 0

export function ok(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}`) }
  else { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}${extra ? ' — ' + extra : ''}`) }
  return cond
}

export function info(msg) { console.log(`    \x1b[90m${msg}\x1b[0m`) }

export function summary() {
  console.log(`\n${passed} passati, ${failed} falliti`)
  return failed === 0
}

/** Identità usa-e-getta. Mai riusare una nsec fra run diversi. */
export function newIdentity(label) {
  const sk = generateSecretKey()
  const pk = getPublicKey(sk)
  return { label, sk, pubkey: pk, npub: nip19.npubEncode(pk), nsec: nip19.nsecEncode(sk) }
}

/**
 * Una sessione = un contesto browser isolato. Serve isolamento vero: Flectos
 * tiene l'identità in localStorage, quindi due pagine dello stesso contesto
 * condividerebbero l'account.
 */
export async function openSession(browser, identity) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))

  await page.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
  await page.getByRole('button', { name: 'Chiave' }).click()
  await page.locator('input[placeholder="nsec1..."]').fill(identity.nsec)
  await page.getByRole('button', { name: 'Accedi' }).click()
  // La chat è pronta quando compare la barra di scrittura o la lista vuota.
  await page.waitForTimeout(4000)
  return { ctx, page, errors, identity }
}

/** Ricarica e rifà il login: l'app non persiste MAI la chiave privata. */
export async function reloadSession(s) {
  await s.page.reload({ waitUntil: 'networkidle', timeout: 60000 })
  await s.page.waitForTimeout(1500)
  const keyTab = s.page.getByRole('button', { name: 'Chiave' })
  if (await keyTab.isVisible().catch(() => false)) {
    await keyTab.click()
    await s.page.locator('input[placeholder="nsec1..."]').fill(s.identity.nsec)
    await s.page.getByRole('button', { name: 'Accedi' }).click()
  } else {
    // Schermata "reinserisci la chiave" dentro l'app.
    const field = s.page.locator('input[placeholder="nsec1..."]').first()
    if (await field.isVisible().catch(() => false)) {
      await field.fill(s.identity.nsec)
      await s.page.getByRole('button', { name: /Sblocca|Accedi/ }).click()
    }
  }
  await s.page.waitForTimeout(4000)
}

export async function launch() {
  return chromium.launch({ headless: !HEADED, args: ['--no-sandbox'] })
}

/** Attende che una condizione diventi vera, o scade. Ritorna true/false. */
export async function waitFor(fn, timeoutMs = 45000, stepMs = 2000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await fn().catch(() => false)) return true
    await new Promise((r) => setTimeout(r, stepMs))
  }
  return false
}
