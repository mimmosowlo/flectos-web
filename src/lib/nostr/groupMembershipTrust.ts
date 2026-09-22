// Valutazione di fiducia della MEMBERSHIP di gruppo, complementare a
// groupKeyTrust.ts (che copre la distribuzione delle chiavi). Qui la domanda è:
// "il mittente di questo messaggio è un membro CORRENTE del gruppo?".
//
// Contesti d'uso:
//  - Tipo B (kind:1060): decifrare con la group key prova solo il POSSESSO di una
//    chiave, un ex-membro che l'ha conservata potrebbe scrivere nel gruppo per
//    sempre (spam, impersonificazione) senza questo controllo.
//  - Tipo A (rumor kind:1059 con tag ["g"]): un ex-membro rimosso non riceve più
//    i wrap dagli client aggiornati, ma può ancora scrivere direttamente a noi.
//
// La member list LOCALE (Dexie groupMembers) è la fonte di verità. Funzioni pure:
// lo stato lo raccoglie il chiamante, così la logica resta testabile.

import type { GroupMember } from '../../types/nostr'
// Anti-rollback: UNA sola implementazione della regola "strettamente più nuovo"
// in tutto il progetto (fix F4, riusata qui dal ramo group_invite per FL-12).
import { shouldApplyReplaceable } from '../../store/replaceableSyncStore'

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

// ── FL-03 (audit 2026-09-21): identità ≠ autorità ───────────────────────────
//
// Il bootstrap di un gruppo Tipo A continua ad accettare la lista dichiarata
// INTERA: troncarla rompe la consegna (lezione di F3, verificata in produzione
// il 2026-08-27, vedi initialMembersForInvite). Quello che non si accetta più è
// l'AUTORITÀ che quella lista si attribuisce da sola: un `role: "admin"` scritto
// dentro il DM di uno sconosciuto non è una nomina. Finché il titolare non
// conferma il gruppo, nessun admin dichiarato dal payload può riscrivere il
// roster, quindi l'attaccante non può usare il gruppo iniettato come base
// d'appoggio per riammettere sé stesso o riscrivere la lista a piacere.
//
// La frizione sta solo dove sta il rischio: se l'invitante è già un contatto
// salvato (o è un nostro altro dispositivo) il gruppo nasce confermato e
// l'utente non vede nulla di diverso da prima. Il badge con il tap di conferma
// compare solo per i gruppi che arrivano da sconosciuti.
export interface InviteBootstrapPlan {
  members: GroupMember[]
  /** false = gruppo NON verificato: badge in UI + un tap per confermarlo. */
  confirmed: boolean
  /**
   * La lista locale è ancora quella minima di bootstrap ({invitante, sé}):
   * "fuori lista" significa "non lo so ancora", non "non è membro".
   */
  membersProvisional: boolean
}

export function planInviteBootstrap(args: {
  declared: GroupMember[] | null
  inviterPubkey: string
  myPubkey: string
  /** true se l'invitante è già in rubrica su questo account. */
  inviterIsKnownContact: boolean
}): InviteBootstrapPlan {
  const members = initialMembersForInvite(args.declared, args.inviterPubkey, args.myPubkey)
  const hasDeclared = !!(args.declared && args.declared.length)
  return {
    members,
    // Self-invite = un nostro altro dispositivo: fidato per costruzione.
    confirmed: args.inviterPubkey === args.myPubkey || args.inviterIsKnownContact,
    membersProvisional: !hasDeclared,
  }
}

// ── FL-12 (audit 2026-09-21): una sola timeline per il roster di un gruppo ──
//
// Il ramo di aggiornamento del Tipo A applicava qualsiasi lista arrivasse da un
// admin noto, senza confronto di recency: un relay che ri-serve un vecchio
// `group_invite` admin ripristina il roster precedente e RIAMMETTE un membro
// rimosso, dopo di che il client incapsula i messaggi futuri anche verso di lui.
// È una regressione di riservatezza, non solo di UI.
//
// Soluzione: la stessa già adottata per il kind:39101 (fix F4) — chiave UNICA per
// gruppo (groupReplaceableKey) e versione strettamente crescente. Il valore è il
// created_at del rumor, firmato dall'autore: stesso modello di fiducia del 39101,
// dove è già in produzione.
//
// `ROSTER_VERSION_REQUIRED = false` durante la finestra di migrazione: un client
// non ancora aggiornato non dichiara alcuna versione nel payload, e rifiutargli
// gli update significherebbe che un rename o un'aggiunta di membro non si
// propagano più (una regressione di usabilità per chiudere un buco di
// riservatezza). Con false i payload SENZA versione si applicano come prima; i
// payload che la dichiarano sono già strettamente monotoni, quindi il replay è
// chiuso per tutti i client aggiornati. Da portare a true quando la telemetria
// dice che nessun client vecchio pubblica più roster.
export const ROSTER_VERSION_REQUIRED = false

export type RosterUpdateVerdict =
  | { apply: true }
  | { apply: false; reason: 'group-unconfirmed' | 'not-admin' | 'stale-roster' | 'unversioned-roster' }

// Decisione pura per il ramo di aggiornamento del Tipo A (addMember, rimozione,
// rinomina). Ordine dei controlli, dal più al meno grave:
//  1. gruppo non confermato → nessuno ha autorità, nemmeno un admin dichiarato;
//  2. mittente non admin → anti-spoofing, come prima del fix;
//  3. payload senza versione → si applica solo in finestra di migrazione;
//  4. versione non più nuova dell'ultima applicata → replay, rifiutato.
export function canApplyRosterUpdate(args: {
  senderPubkey: string
  members: Array<{ pubkey: string; role: GroupMember['role'] }>
  /** Gruppo creato da uno sconosciuto e non ancora confermato dal titolare. */
  groupConfirmed: boolean
  /** created_at del payload in arrivo (rumor firmato dall'autore). */
  incomingCreatedAt: number
  /** Ultimo created_at applicato per questo gruppo (undefined = nessuno). */
  lastAppliedCreatedAt: number | undefined
  /** true se il payload dichiara `rosterVersion` (client aggiornato). */
  payloadDeclaresVersion: boolean
  /** Override per i test / per la finestra di migrazione. */
  requireVersion?: boolean
}): RosterUpdateVerdict {
  if (!args.groupConfirmed) return { apply: false, reason: 'group-unconfirmed' }
  const isFromAdmin = args.members.some(
    m => m.pubkey === args.senderPubkey && m.role === 'admin'
  )
  if (!isFromAdmin) return { apply: false, reason: 'not-admin' }
  if (!args.payloadDeclaresVersion) {
    return (args.requireVersion ?? ROSTER_VERSION_REQUIRED)
      ? { apply: false, reason: 'unversioned-roster' }
      : { apply: true }
  }
  if (!shouldApplyReplaceable(args.lastAppliedCreatedAt, args.incomingCreatedAt)) {
    return { apply: false, reason: 'stale-roster' }
  }
  return { apply: true }
}
