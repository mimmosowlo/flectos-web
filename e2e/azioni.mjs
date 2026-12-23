// Azioni sull'interfaccia, condivise fra i file di test.
//
// Tenute separate dai test perché i selettori sono la parte fragile: quando la UI
// cambia si aggiorna qui e non in venti punti.

import { waitFor } from './harness.mjs'

export const MSG_INPUT = 'textarea[placeholder*="Scrivi"]'

/** Crea un gruppo dalla UI. Ritorna il testo d'errore mostrato, o null. */
export async function createGroup(page, { name, members, type = 'Piccolo (≤10)' }) {
  // A lista vuota il pulsante ha l'etichetta "Nuova chat"; con conversazioni
  // presenti diventa un "+". L'aria-label e' l'unica cosa stabile fra i due stati.
  await page.locator('[aria-label="Avvia nuova conversazione"]').first().click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Gruppo', exact: true }).click()
  await page.waitForTimeout(800)
  await page.locator('input[placeholder="Nome del gruppo"]').fill(name)
  await page.getByRole('button', { name: type }).click()
  for (const npub of members) {
    await page.locator('input[placeholder*="npub1"]').fill(npub)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(700)
  }
  await page.getByRole('button', { name: 'Crea', exact: true }).click()
  await page.waitForTimeout(7000)
  const stillOpen = await page.getByRole('button', { name: 'Crea', exact: true }).isVisible().catch(() => false)
  if (!stillOpen) return null
  const body = await page.locator('body').innerText()
  return body.split('\n').find(l => /fallit|errore|non riuscit/i.test(l)) || 'modale ancora aperta'
}

/** Apre una chat 1:1 verso `npub`. */
export async function apriChatPrivata(page, npub) {
  await page.locator('[aria-label="Avvia nuova conversazione"]').first().click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Chat privata' }).click()
  await page.waitForTimeout(700)
  await page.locator('input[placeholder*="npub1"]').fill(npub)
  await page.getByRole('button', { name: 'Inizia chat' }).click()
  await page.waitForTimeout(3000)
}

/** La conversazione compare nella lista laterale? */
export function inLista(page, nome) {
  return page.getByRole('button', { name: new RegExp(nome) }).count().then(n => n > 0)
}

/** Apre la conversazione dalla lista. */
export async function apri(page, nome) {
  await page.getByRole('button', { name: new RegExp(nome) }).first().click()
  await page.waitForTimeout(2500)
}

/**
 * Accetta un invito a un gruppo, se presente.
 *
 * I gruppi GRANDI richiedono un consenso esplicito: l'invitato riceve una scheda
 * "Invito da …" con il pulsante Accetta, e il gruppo entra nella lista solo dopo.
 * I gruppi piccoli no, i membri vengono aggiunti direttamente. Asimmetria voluta,
 * ma va gestita o il test scambia "invito in attesa" per "gruppo non arrivato".
 */
export async function accettaInvito(page, nome, timeout = 60000) {
  const arrivato = await waitFor(async () =>
    (await page.locator('body').innerText()).includes(nome), timeout)
  if (!arrivato) return false
  const btn = page.getByRole('button', { name: 'Accetta' })
  if ((await btn.count()) === 0) return true   // nessun consenso richiesto
  await btn.first().click()
  await page.waitForTimeout(4000)
  return true
}

export async function attendiEApri(page, nome, timeout = 60000) {
  const c = await waitFor(() => inLista(page, nome), timeout)
  if (c) {
    await apri(page, nome)
    await confermaGruppo(page)
  }
  return c
}

/**
 * Conferma un gruppo "non verificato", se la richiesta c'e'.
 *
 * Chi viene aggiunto a un gruppo da qualcuno che NON e' fra i suoi contatti deve
 * confermarlo prima di poter scrivere (FL-03/FL-12): finche' non lo fa, la barra
 * di scrittura non c'e'. Le identita' dei test sono sempre sconosciute fra loro,
 * quindi senza questo passo ogni invio di un invitato restava appeso.
 * Ritorna true se la richiesta c'era ed e' stata confermata.
 */
export async function confermaGruppo(page) {
  const btn = page.getByRole('button', { name: 'Conferma gruppo' })
  if ((await btn.count()) === 0) return false
  await btn.first().click()
  await page.waitForTimeout(2500)
  return true
}

export async function invia(page, testo) {
  await page.locator(MSG_INPUT).fill(testo)
  await page.getByRole('button', { name: 'Invia' }).click()
  await page.waitForTimeout(3500)
}

/**
 * Invio rapido, per COSTRUIRE una cronologia lunga: attende poco e non verifica
 * nulla. Da non usare quando l'esito dell'invio e' il soggetto del test.
 */
export async function inviaVeloce(page, testo) {
  await page.locator(MSG_INPUT).fill(testo)
  await page.getByRole('button', { name: 'Invia' }).click()
  await page.waitForTimeout(600)
}

/** Quante bolle contengono ESATTAMENTE questo testo. */
export function conta(page, testo) {
  return page.getByText(testo, { exact: true }).count()
}

export function vede(page, testo, timeout = 60000) {
  return waitFor(async () => (await conta(page, testo)) > 0, timeout)
}

/**
 * Come `vede`, ma con una espressione regolare.
 *
 * `conta` confronta il testo ESATTO, di proposito. Va benissimo per le bolle dei
 * messaggi, di cui si conosce il contenuto per intero, ma non per le righe che
 * ne contengono una parte variabile, una riga di chiamata è "Chiamata in uscita
 * · 0:04", e cercare `'Chiamata'` in modo esatto non trova mai niente. Sono
 * fallimenti che sembrano difetti del prodotto e non lo sono.
 */
export function vedeMotivo(page, regex, timeout = 60000) {
  return waitFor(async () => (await page.getByText(regex).count()) > 0, timeout)
}

/**
 * Apre il menu contestuale della bolla il cui testo è ESATTAMENTE `testo`.
 *
 * Si risale dal nodo di testo al primo antenato che contiene UN SOLO pulsante
 * "Opzioni messaggio". Serve precisione: in una chat 1:1 i messaggi consecutivi
 * dello stesso mittente stanno in un contenitore comune, e prendere un antenato
 * troppo alto apriva il menu del messaggio sbagliato, cancellandone un altro.
 */
export async function menuDi(page, testo) {
  const marcato = await page.evaluate((txt) => {
    // TUTTE le occorrenze, non la prima: lo stesso testo compare anche
    // nell'anteprima della barra laterale, che non ha alcun pulsante opzioni.
    const leaves = [...document.querySelectorAll('*')]
      .filter(e => e.children.length === 0 && e.textContent.trim() === txt)
    for (const leaf of leaves) {
      let n = leaf
      while (n) {
        const btns = n.querySelectorAll('button[aria-label="Opzioni messaggio"]')
        if (btns.length === 1) { btns[0].setAttribute('data-e2e-target', '1'); return true }
        if (btns.length > 1) break
        n = n.parentElement
      }
    }
    return false
  }, testo)
  if (!marcato) throw new Error(`bolla non trovata o ambigua: ${testo}`)
  await page.locator('button[data-e2e-target="1"]').click()
  await page.evaluate(() =>
    document.querySelectorAll('[data-e2e-target]').forEach(e => e.removeAttribute('data-e2e-target')))
  await page.waitForTimeout(1000)
}

/** Voci presenti nel menu contestuale aperto. */
export async function vociMenu(page) {
  const tutte = await page.locator('button').allTextContents()
  return tutte.map(t => t.trim()).filter(t =>
    ['Rispondi', 'Inoltra', 'Elimina', 'Elimina per tutti', 'Copia testo', 'Dettagli consegna'].includes(t))
}

/** "Elimina" (solo per me): apre il menu, clicca, conferma. */
export async function eliminaPerMe(page, testo) {
  await menuDi(page, testo)
  await page.getByRole('button', { name: 'Elimina', exact: true }).first().click()
  await page.waitForTimeout(600)
  // Il pannello di conferma sostituisce la voce: il secondo "Elimina" conferma.
  const conferma = page.getByRole('button', { name: 'Elimina', exact: true })
  if (await conferma.count()) await conferma.first().click()
  await page.waitForTimeout(2500)
}

export async function eliminaPerTutti(page, testo) {
  await menuDi(page, testo)
  await page.getByRole('button', { name: 'Elimina per tutti' }).first().click()
  await page.waitForTimeout(3000)
}

export async function rispondiA(page, testo, risposta) {
  await menuDi(page, testo)
  await page.getByRole('button', { name: 'Rispondi' }).first().click()
  await page.waitForTimeout(800)
  await invia(page, risposta)
}

export async function reagisci(page, testo, emoji = '👍') {
  await menuDi(page, testo)
  await page.getByRole('button', { name: emoji }).first().click()
  await page.waitForTimeout(2500)
}

/** Apre "Inoltra" e ritorna le destinazioni offerte. */
export async function destinazioniInoltro(page, testo) {
  await menuDi(page, testo)
  await page.getByRole('button', { name: 'Inoltra' }).first().click()
  await page.waitForTimeout(1500)
  const body = await page.locator('body').innerText()
  // Le intestazioni hanno `text-transform: uppercase`, e innerText restituisce il
  // testo GIA' trasformato: il confronto va fatto senza distinguere maiuscole.
  return { haGruppi: /gruppi/i.test(body), haContatti: /contatti/i.test(body), body }
}

/**
 * Clicca una destinazione DENTRO il modale d'inoltro.
 *
 * Lo scoping al dialog non e' pignoleria: il nome del gruppo compare anche nella
 * lista laterale, che pero' e' coperta dall'overlay, un click non scopato finiva
 * sull'elemento sbagliato e restava appeso.
 */
export async function scegliDestinazione(page, nomeDestinazione) {
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(nomeDestinazione) })
    .first().click()
  await page.waitForTimeout(4000)
}

export async function inoltraA(page, testo, nomeDestinazione) {
  await destinazioniInoltro(page, testo)
  await scegliDestinazione(page, nomeDestinazione)
}

/**
 * Rimuove UN membro preciso dal pannello Info gruppo.
 *
 * Ogni membro e' un <li> con un bottone title="Rimuovi membro", e il clic rimuove
 * SENZA conferma. Puntare la riga giusta e' obbligatorio: un `.first()` cieco
 * rimuoveva il membro sbagliato, e un finto passo di "conferma" ne rimuoveva un
 * secondo.
 */
export async function rimuoviMembro(page, npub) {
  await page.getByRole('button', { name: 'ℹ️' }).first().click()
  await page.waitForTimeout(2000)
  // Il nome mostrato per un'identita' senza profilo e' l'npub troncato: si cerca
  // per prefisso, che e' stabile.
  // L'npub mostrato e' troncato a 12 caratteri prima dell'ellissi.
  const prefisso = npub.slice(0, 12)
  const riga = page.locator('li').filter({ hasText: prefisso })
  if ((await riga.count()) === 0) return false
  const btn = riga.first().locator('button[title="Rimuovi membro"]')
  if ((await btn.count()) === 0) return false
  await btn.click()
  await page.waitForTimeout(5000)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1200)
  return true
}

/** Numero di relay connessi, letto dall'indicatore "N/M relay". */
export async function statoRelay(page) {
  const t = await page.getByRole('button', { name: /relay/ }).first().textContent()
  const m = (t || '').match(/(\d+)\s*\/\s*(\d+)/)
  return m ? { connessi: +m[1], totali: +m[2] } : null
}
