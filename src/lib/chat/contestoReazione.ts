// FL-23 (audit 2026-09-21): una reazione appartiene a UNA conversazione.
//
// Il rumor di una reazione (NIP-25 kind:7) porta l'id del messaggio bersaglio e
// nient'altro che dica DOVE quella reazione è stata emessa. Lo store la applicava
// per `rumorId`, che è un identificatore globale: bastava conoscere l'id di un
// messaggio di un'ALTRA conversazione per fargli comparire una reazione. E l'id
// non è un segreto: viaggia nei tag `e` delle risposte e degli inoltri, quindi un
// membro del gruppo A può venire a sapere l'id di un messaggio del gruppo B (o di
// un DM altrui) e reagirvi — comparendo dove non è membro.
//
// Non è un problema di crittografia: la reazione è autentica, è di chi dice di
// essere. È un problema di CONTESTO, e si chiude legando ogni reazione alla
// conversazione in cui è arrivata e mostrandola solo lì.
//
// ── Perché una chiave di contesto e non un confronto di oggetti ────────────
//
// La chiave si costruisce in UN punto solo (qui) e si usa in tutti gli altri:
// chi la scrive a mano in un componente è la copia che un giorno diverge, e una
// chiave che non combacia fa sparire una reazione legittima — un guasto visibile
// ma silenzioso nella causa.
//
// Per un DM il contesto è l'ALTRA persona, non chi reagisce: la mia reazione
// torna indietro come self-copy (mittente = io) e deve finire nella stessa
// conversazione della reazione che ho appena messo io. Nel gruppo è il groupId.
export type ContestoReazione = string

/** Contesto di un messaggio di gruppo. */
export function contestoGruppo(groupId: string): ContestoReazione {
  return `g:${groupId}`
}

/** Contesto di un DM con [peerPubkey]. */
export function contestoDm(peerPubkey: string): ContestoReazione {
  return `dm:${peerPubkey.toLowerCase()}`
}

/**
 * Il contesto di una reazione che ARRIVA.
 *
 * `groupId` c'è quando il rumor ha il tag `g` (messaggio o controllo di gruppo):
 * allora il contesto è il gruppo. Altrimenti è un DM, e il contesto è l'ALTRA
 * persona: chi ha reagito se non sono io, il destinatario se sono io (è il caso
 * della self-copy della mia stessa reazione, che deve finire nella conversazione
 * giusta).
 *
 * Se manca il destinatario su una self-copy non c'è modo di sapere con chi fosse
 * il DM: si ricade sul mittente, che per una self-copy è me. La reazione non
 * comparirà — ed è il comportamento prudente: meglio non mostrare una reazione
 * che mostrarla nella conversazione sbagliata.
 */
export function contestoDiReazione(
  groupId: string | undefined,
  senderPubkey: string,
  myPubkey: string,
  recipientPubkey: string | undefined,
): ContestoReazione {
  if (groupId) return contestoGruppo(groupId)
  const peer = senderPubkey === myPubkey ? (recipientPubkey ?? senderPubkey) : senderPubkey
  return contestoDm(peer)
}

/**
 * Le reazioni di [perContesto] che appartengono a [contesto].
 *
 * È una LETTURA, non un filtro: il contesto è parte della chiave (vedi
 * `reactionStore`), quindi due conversazioni non possono interferire. Si
 * restituisce `undefined` quando non c'è niente, così i chiamanti tengono la
 * stessa forma di prima (`emojiMap` accetta `undefined`) senza casi speciali.
 */
export function reazioniNelContesto<T>(
  perContesto: Record<string, Record<string, T>> | undefined,
  contesto: ContestoReazione,
): Record<string, T> | undefined {
  const out = perContesto?.[contesto]
  return out && Object.keys(out).length > 0 ? out : undefined
}
