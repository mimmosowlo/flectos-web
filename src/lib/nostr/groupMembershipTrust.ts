// Valutazione di fiducia della MEMBERSHIP di gruppo, complementare a
// groupKeyTrust.ts (che copre la distribuzione delle chiavi). Qui la domanda è:
// "il mittente di questo messaggio è un membro CORRENTE del gruppo?".
//
// Contesti d'uso:
//  - Tipo B (kind:1060): decifrare con la group key prova solo il POSSESSO di una
//    chiave — un ex-membro che l'ha conservata potrebbe scrivere nel gruppo per
//    sempre (spam, impersonificazione) senza questo controllo.
//  - Tipo A (rumor kind:1059 con tag ["g"]): un ex-membro rimosso non riceve più
//    i wrap dagli client aggiornati, ma può ancora scrivere direttamente a noi.
//
// La member list LOCALE (Dexie groupMembers) è la fonte di verità. Funzioni pure:
// lo stato lo raccoglie il chiamante, così la logica resta testabile.

import type { GroupMember } from '../../types/nostr'

export type MembershipVerdict =
  | 'accept'  // mittente membro corrente della lista locale (o noi stessi)
  | 'reject'  // mittente NON nella member list locale (es. ex-membro)
  | 'defer'   // member list locale non ancora nota: bufferizza e rivaluta dopo

// Verdetto per un messaggio di gruppo in arrivo. Regole:
//  - i PROPRI eventi (sender === myPubkey) sono sempre accettati: la self-copy
//    resta leggibile anche se per qualsiasi motivo non siamo nella lista locale;
//  - lista locale VUOTA (mai caricata: i messaggi possono arrivare prima del
//    kind:39101 / del group_invite) → NON scartare alla cieca: il chiamante
//    bufferizza l'evento e lo riprocessa quando la lista arriva;
//  - lista nota e mittente assente → reject.
// Trade-off voluto e documentato: i messaggi STORICI di un ex-membro (legittimi
// quando era dentro) vengono scartati se la lista corrente non lo include più.
export function evaluateGroupSender(
  senderPubkey: string,
  localMembers: Array<{ pubkey: string }>,
  myPubkey?: string,
  /**
   * La lista locale e' ancora quella MINIMA di bootstrap ({invitante, sé}), perché
   * il gruppo è nato da un invito e l'admin non ha ancora confermato i membri veri
   * (vedi initialMembersForInvite). In quello stato "non nella lista" non significa
   * "non è membro": significa "non lo so ancora".
   */
  membersProvisional?: boolean
): MembershipVerdict {
  if (myPubkey && senderPubkey === myPubkey) return 'accept'
  if (localMembers.length === 0) return 'defer'
  if (localMembers.some(m => m.pubkey === senderPubkey)) return 'accept'
  // Senza questo ramo F3 e il gate si sommavano in un guasto: la lista troncata
  // faceva scartare i messaggi di TUTTI i membri veri tranne l'invitante, e niente
  // li recuperava piu'. Ora restano in attesa e compaiono appena l'admin conferma.
  return membersProvisional ? 'defer' : 'reject'
}

// Member list iniziale per un gruppo NUOVO accettato via payload group_invite.
//
// Si accetta la lista DICHIARATA dall'invitante. C'e' stato un tentativo (fix F3)
// di non fidarsene e tenere solo {invitante: admin, sé: member}, contro un
// invitante che elencasse persone mai coinvolte per dare autorevolezza al gruppo.
// E' stato rimosso, per due ragioni misurate:
//
//  1. Non proteggeva. Il bootstrap rende l'invitante admin nella lista locale, e
//     il ramo di aggiornamento accetta qualsiasi lista da un admin: bastava un
//     SECONDO group_invite subito dopo per far applicare quella fabbricata.
//     Costo per l'attaccante: un messaggio in piu'.
//  2. Rompeva ogni gruppo nuovo. Con la lista troncata, il gate membership
//     scartava i messaggi di tutti i membri veri tranne l'invitante, e niente li
//     recuperava: l'admin non ha motivo di ripubblicare la lista. Verificato su
//     produzione il 2026-08-27 (B e C non si vedevano fra loro; solo i messaggi
//     dell'admin arrivavano a entrambi).
//
// Resta il fallback quando la lista NON c'e' (invito vecchio): li' si conosce
// davvero solo {invitante, sé}, e il chiamante marca il gruppo come provvisorio.
export function initialMembersForInvite(
  declared: GroupMember[] | null,
  inviterPubkey: string,
  myPubkey: string
): GroupMember[] {
  if (declared && declared.length) return declared
  if (inviterPubkey === myPubkey) return [{ pubkey: myPubkey, role: 'admin' }]
  return [
    { pubkey: inviterPubkey, role: 'admin' },
    { pubkey: myPubkey, role: 'member' },
  ]
}

// Nucleo puro di database.replaceGroupMembers: dato lo stato locale e una lista
// AUTORITATIVA ricevuta (da un admin noto), calcola chi va rimosso (i locali non
// confermati) e la lista finale da scrivere. I ruoli arrivano dalla lista
// ricevuta (è lei la fonte); addedAt è preservato per i membri già presenti, così
// un update non resetta la "data di ingresso" di chi resta.
export function planMemberListReplace<T extends { pubkey: string; addedAt: number }>(
  current: T[],
  incoming: T[]
): { stale: T[]; merged: T[] } {
  const currentByPubkey = new Map(current.map(m => [m.pubkey, m]))
  const keep = new Set(incoming.map(m => m.pubkey))
  const stale = current.filter(m => !keep.has(m.pubkey))
  const merged = incoming.map(m => {
    const prev = currentByPubkey.get(m.pubkey)
    return prev ? { ...m, addedAt: prev.addedAt } : m
  })
  return { stale, merged }
}
