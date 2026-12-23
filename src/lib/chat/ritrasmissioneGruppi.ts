// Coda di uscita dei messaggi di GRUPPO sul web (audit 2026-12-05, W-UX-3).
//
// Prima un messaggio di gruppo compariva come inviato anche quando nessun relay
// lo aveva accettato: il Tipo B pubblicava in background e un fallimento finiva
// solo in console, il Tipo A non distingueva i membri raggiunti da quelli no.
// Android ha la sua coda persistente; qui si tengono gli eventi GIÀ FIRMATI che
// non sono partiti, per ripubblicarli identici.
//
// Perché gli stessi eventi e non eventi nuovi: nel Tipo A ogni membro riceve un
// gift wrap a parte, e se il fallimento riguarda solo alcuni, rifare tutto
// manderebbe un doppione a chi l'aveva già ricevuto. Ripubblicando solo i wrap
// non partiti, chi l'ha già non vede niente di nuovo.
//
// In memoria e non su disco: un gift wrap firmato porta in chiaro i destinatari
// nei tag. Dopo un ricaricamento la coda è vuota e il "Riprova" manda il
// messaggio da capo (vedi GroupChatWindow).

import type { Event } from 'nostr-tools'

export type Pubblica = (ev: Event) => Promise<unknown>

const pendenti = new Map<string, Event[]>()
const inVolo = new Set<string>()

/**
 * Pubblica gli eventi di un messaggio. Quelli rifiutati restano in coda per il
 * messaggio `messageId`. Vero se sono partiti tutti.
 */
export async function pubblicaEventiGruppo(messageId: string, eventi: Event[], pubblica: Pubblica): Promise<boolean> {
  const esiti = await Promise.allSettled(eventi.map((e) => pubblica(e)))
  const falliti = eventi.filter((_, i) => esiti[i].status === 'rejected')
  if (falliti.length > 0) pendenti.set(messageId, falliti)
  else pendenti.delete(messageId)
  return falliti.length === 0
}

/**
 * Ripubblica ciò che di `messageId` non era partito.
 * - `true`: ora è partito tutto;
 * - `false`: qualcosa è ancora fallito;
 * - `'inVolo'`: un altro tentativo è già in corso, il suo esito arriverà da lì;
 * - `null`: non c'è niente in coda (pagina ricaricata): va rifatto da capo.
 */
export async function ripubblicaGruppo(messageId: string, pubblica: Pubblica): Promise<boolean | 'inVolo' | null> {
  const eventi = pendenti.get(messageId)
  if (!eventi) return null
  if (inVolo.has(messageId)) return 'inVolo'
  inVolo.add(messageId)
  try {
    return await pubblicaEventiGruppo(messageId, eventi, pubblica)
  } finally {
    inVolo.delete(messageId)
  }
}

/** Il messaggio non va più spedito (cancellato, scaduto, gruppo lasciato). */
export function rimuoviDallaCodaGruppi(messageId: string): void {
  pendenti.delete(messageId)
}

/** Messaggi con eventi ancora da far partire. */
export function messaggiGruppoInCoda(): string[] {
  return [...pendenti.keys()]
}

/** Logout o cambio identità: gli eventi firmati non devono passare alla successiva. */
export function svuotaCodaGruppi(): void {
  pendenti.clear()
  inVolo.clear()
}
