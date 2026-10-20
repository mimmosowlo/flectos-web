// FL-31 (audit 2026-09-21): la risposta di un signer NIP-46 va legata alla
// richiesta, non solo accettata.
//
// `sign_event` manda al bunker un template e riceve un EVENTO FIRMATO, che il
// chiamante pubblica come se fosse il proprio. Fino a qui l'unica garanzia era
// che la risposta fosse cifrata e firmata dal bunker giusto (lo fa
// `BunkerSigner` di nostr-tools, che filtra per `authors: [bunker]` e `#p` e
// correla l'`id` di richiesta): nessuno confrontava l'evento RICEVUTO con quello
// RICHIESTO.
//
// Perché conta, se il bunker è il nostro signer? Perché "il signer" è un'app di
// TERZI, scelta dall'utente (Amber, nsec.app, un'estensione), e la sua risposta
// non è verificabile da fuori. Un bunker che restituisse un evento diverso — un
// altro `kind`, un altro `content`, o un evento firmato da un'ALTRA chiave — non
// verrebbe notato da nessuno: il nostro codice lo pubblicherebbe come la
// richiesta che credeva di aver fatto. Non è un attacco da relay, è la
// differenza fra "il signer ha approvato questo" e "il signer ha approvato
// qualcos'altro".
//
// ── Cosa si controlla, e cosa NO ──────────────────────────────────────────
//
// SI controlla:
//  - `pubkey` = quella dell'identità (un signer non può restituire un evento di
//    un'altra chiave: se lo fa, l'evento non è nostro);
//  - `kind` e `content` = quelli richiesti, perché sono ciò che l'utente ha
//    approvato;
//  - i TAG richiesti sono tutti presenti (sottoinsieme: vedi sotto).
//
// NON si controlla:
//  - `created_at`: la policy generica ammette una data diversa. Per i controlli
//    di gruppo 39100/39101, signEventTemplate richiede invece il timestamp esatto
//    prima di permettere la pubblicazione (ordinamento anti-replay, FL-12);
//  - i tag IN PIÙ: alcuni signer aggiungono un tag proprio (`client`, `nonce`) e
//    rifiutarli romperebbe la firma su un comportamento previsto dal protocollo.
//    La richiesta deve essere rispettata, non replicata alla lettera;
//  - la FIRMA dell'evento interno con `verifyEvent`: sulla scia di FL-17, un
//    signer che serializza in modo diverso (escape di `=` nel base64) produce un
//    `id` che non ricomincia dai campi, e `verifyEvent` lo rifiuterebbe — cioè
//    romperemmo la firma di client legittimi per una proprietà che il canale già
//    garantisce (la risposta arriva cifrata NIP-44 e firmata dal bunker).
import type { Event, EventTemplate } from 'nostr-tools'

/** Esito della verifica: `ok` oppure il motivo, che è un CODICE per chi traduce. */
export type EsitoLegame = { ok: true } | { ok: false; motivo: LegameMotivo }

export type LegameMotivo = 'pubkey' | 'kind' | 'content' | 'tag'

/**
 * L'evento firmato corrisponde alla richiesta fatta a QUESTA identità?
 *
 * Funzione pura: si prova senza signer, senza relay e senza cifratura, ed è la
 * proprietà che deve restare vera.
 */
export function legaEventoAllaRichiesta(
  template: EventTemplate,
  firmato: Event,
  pubkeyAttesa: string,
): EsitoLegame {
  const attesa = pubkeyAttesa.toLowerCase()
  if (typeof firmato?.pubkey !== 'string' || firmato.pubkey.toLowerCase() !== attesa) {
    return { ok: false, motivo: 'pubkey' }
  }
  if (firmato.kind !== template.kind) return { ok: false, motivo: 'kind' }
  if (firmato.content !== template.content) return { ok: false, motivo: 'content' }

  // Sottoinsieme, non uguaglianza: ogni tag chiesto deve esserci, quelli in più
  // sono ammessi (vedi il commento in testa).
  const presenti = new Set((firmato.tags ?? []).map((t) => t.join('\u0000')))
  for (const tag of template.tags ?? []) {
    if (!presenti.has(tag.join('\u0000'))) return { ok: false, motivo: 'tag' }
  }
  return { ok: true }
}
