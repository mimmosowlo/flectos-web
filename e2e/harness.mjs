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
  else { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}${extra ? ', ' + extra : ''}`) }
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
export async function openSession(browser, identity, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    // Le chiamate hanno bisogno di microfono e fotocamera: senza il permesso
    // concesso in anticipo, getUserMedia apre un prompt che in headless nessuno
    // chiude e il test resta appeso.
    ...(opts.media ? { permissions: ['microphone', 'camera'] } : {}),
  })
  // Preferenze seminate PRIMA che l'app parta: guidare la UI delle Impostazioni
  // a ogni test la renderebbe fragile, e qui l'oggetto del test sono le
  // chiamate, non gli interruttori. Il formato è quello di zustand/persist, che
  // fonde con i default: bastano le chiavi che servono.
  // Conta le RTCPeerConnection create. Serve a verificare in un browser VERO
  // l'invariante di privacy delle chiamate: chi riceve non deve crearne nessuna
  // finché non accetta, altrimenti il chiamante impara il suo indirizzo IP
  // semplicemente facendo squillare.
  if (opts.instrumentWebrtc) {
    await ctx.addInitScript(() => {
      window.__pcCount = 0
      const Originale = window.RTCPeerConnection
      if (!Originale) return
      window.RTCPeerConnection = class extends Originale {
        constructor(...args) {
          super(...args)
          window.__pcCount = (window.__pcCount ?? 0) + 1
        }
      }
    })
  }
  if (opts.settings) {
    const payload = JSON.stringify({ state: opts.settings, version: 0 })
    await ctx.addInitScript((v) => {
      try { localStorage.setItem('nostr-settings', v) } catch { /* storage negato */ }
    }, payload)
  }
  /**
   * Lingua seminata PRIMA che l'app parta.
   *
   * Serve perché altrimenti la lingua la decide il sistema che esegue i test:
   * su una macchina italiana l'app parte in italiano, su una inglese in
   * inglese. I test che selezionano «Impostazioni» o «Menu account» per nome
   * passerebbero o fallirebbero a seconda di dove girano — il difetto peggiore
   * per un test: verde in locale, rosso altrove, per un motivo che non c'entra
   * con il codice.
   */
  if (opts.locale) {
    const payload = JSON.stringify({ state: { locale: opts.locale, isManual: true }, version: 0 })
    await ctx.addInitScript((v) => {
      try { localStorage.setItem('nostr-locale', v) } catch { /* storage negato */ }
    }, payload)
  }
  // Aggancio al contesto PRIMA che l'app parta: init script e ascolto delle
  // richieste che devono vedere anche il primo login (non solo quelli dopo).
  if (opts.onContext) await opts.onContext(ctx)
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

/**
 * Ricarica e rifà il login: l'app non persiste MAI la chiave privata.
 *
 * Si passa esplicitamente da /#/login invece di ricaricare in-place: su rotte
 * diverse dalla chat (Drive, Impostazioni) la schermata di rientro cambia, e un
 * reload cieco lasciava il test appeso su un campo che non esisteva.
 * localStorage e IndexedDB sopravvivono comunque, è quello che i test sulla
 * persistenza devono verificare.
 */
export async function reloadSession(s) {
  // Si torna alla rotta CHAT, non a /#/login: la sessione ricorda la pubkey ma non
  // la chiave, e il campo per reinserirla esiste solo li'. Su /#/drive l'app dice
  // "serve un login con nsec" senza offrire dove metterla.
  await s.page.goto(`${BASE}/#/`, { waitUntil: 'networkidle', timeout: 60000 })
  // Il goto verso un'ancora diversa NON ricarica la pagina: senza questo reload
  // esplicito la sessione restava viva in memoria e il campo non compariva mai.
  await s.page.reload({ waitUntil: 'networkidle', timeout: 60000 })
  await s.page.waitForTimeout(2500)
  const tab = s.page.getByRole('button', { name: 'Chiave' })
  if (await tab.isVisible().catch(() => false)) await tab.click()
  const campo = s.page.locator('input[placeholder="nsec1..."]').first()
  await campo.waitFor({ state: 'visible', timeout: 20000 })
  await campo.fill(s.identity.nsec)
  await s.page.getByRole('button', { name: /Accedi|Sblocca/ }).first().click()
  await s.page.waitForTimeout(4000)
}

export async function launch(opts = {}) {
  const args = ['--no-sandbox']
  if (opts.media) {
    // Sorgenti sintetiche al posto di webcam e microfono reali: in CI non ci
    // sono, e su una macchina vera non si vuole accendere la telecamera per
    // eseguire i test.
    args.push('--use-fake-device-for-media-capture', '--use-fake-ui-for-media-stream')
  }
  return chromium.launch({ headless: !HEADED, args })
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
