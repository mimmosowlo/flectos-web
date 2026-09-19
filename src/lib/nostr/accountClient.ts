// Export e cancellazione dei dati che l'OPERATORE conserva (GDPR Art. 17 e 20).
//
// Da non confondere col backup: quello esporta i dati locali dell'utente
// (messaggi, gruppi, Drive) ed è cifrato con la sua chiave. Qui si tratta dei
// dati che stanno sui nostri server e che l'utente non può vedere da nessuna
// altra parte: registro dei nomi NIP-05, abbonamenti con i riferimenti di
// pagamento, dispositivi registrati per le notifiche.

import { signedPost } from './entitlementClient'
import type { LoginMethod } from '../../store/authStore'
import { traduciNote } from '../api/errori'

/** Deve combaciare con CONFERMA in functions/api/account/delete.ts. */
export const CONFERMA_ELIMINAZIONE = 'ELIMINA IL MIO ACCOUNT'

export interface AccountExport {
  pubkey_hex: string
  generato_il: number
  nip05: unknown[]
  entitlements: unknown[]
  blob: unknown[]
  push: unknown[]
  reminder: unknown[]
  /** Già tradotte in prosa da `conNoteTradotte`: l'API le manda come codici. */
  note: string[]
}

export interface EsitoEliminazione {
  ok: true
  cancellato: {
    nip05_revocati: number
    entitlements_rimossi: number
    blob_rimossi: number
    oggetti_cancellati: number
    push_rimossi: number
    reminder_rimossi: number
    rate_limit_rimossi: number
  }
  copia_finale: AccountExport
  /** Già tradotte in prosa: vedi `EsitoEliminazione`. */
  note: string[]
}

/**
 * Traduce le `note` di una risposta e restituisce l'oggetto aggiornato.
 *
 * L'API manda CODICI (`ACCOUNT_EXPORT_NOTE_MESSAGES`, …) perché non sa in che
 * lingua leggerà chi scarica l'export. Il campo arriva in un file JSON che
 * l'utente apre, e senza questo passaggio ci troverebbe codici in maiuscolo al
 * posto delle spiegazioni: un identificatore per macchine dentro un documento
 * scritto per una persona.
 *
 * Si applica QUI e non nel componente: è il confine fra il contratto dell'API e
 * ciò che l'app mostra, ed è l'unico punto che conosce entrambi.
 */
function conNoteTradotte<T extends { note?: string[] }>(risposta: T): T {
  return { ...risposta, note: traduciNote(risposta.note) }
}

/** Scarica tutto ciò che il servizio conserva sulla propria pubkey. */
export async function esportaAccount(loginMethod: LoginMethod): Promise<AccountExport> {
  return conNoteTradotte(await signedPost<AccountExport>('/api/account/export', {}, loginMethod))
}

/**
 * Elimina tutto ciò che il servizio conserva sulla propria pubkey.
 *
 * La conferma viaggia nel BODY, quindi rientra in ciò che la firma NIP-98
 * copre: non si può aggiungere a una richiesta firmata per altro. La firma
 * prova chi sta chiedendo, non che abbia capito cosa comporta.
 */
export async function eliminaAccount(loginMethod: LoginMethod): Promise<EsitoEliminazione> {
  const esito = await signedPost<EsitoEliminazione>(
    '/api/account/delete',
    { conferma: CONFERMA_ELIMINAZIONE },
    loginMethod,
  )
  // Anche il campo annidato: `copia_finale` è lo stesso export, con le sue note.
  return { ...esito, note: traduciNote(esito.note), copia_finale: conNoteTradotte(esito.copia_finale) }
}

/**
 * Salva un oggetto come file JSON.
 *
 * Object URL e non `data:`: la CSP dell'app non consente `data:` come
 * navigazione, e un export può essere grande.
 */
export function scaricaJson(nome: string, dati: unknown): void {
  const blob = new Blob([JSON.stringify(dati, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  a.click()
  // Revoca differita: alcuni browser leggono il blob dopo il click.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
