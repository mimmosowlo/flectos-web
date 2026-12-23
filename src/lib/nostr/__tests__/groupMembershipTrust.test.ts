// Trust della MEMBERSHIP di gruppo (fix F1/F2/F3) + anti-rollback replaceable
// (fix F4, logica pura di replaceableSyncStore). Vedi groupMembershipTrust.ts.
import { describe, it, expect } from 'vitest'
import {
  evaluateGroupSender,
  initialMembersForInvite,
  planMemberListReplace,
  planInviteBootstrap,
  canApplyRosterUpdate,
} from '../groupMembershipTrust'
import { shouldApplyReplaceable, groupReplaceableKey } from '../../../store/replaceableSyncStore'
import type { GroupMember } from '../../../types/nostr'

const ADMIN = 'a'.repeat(64)
const MEMBER = 'b'.repeat(64)
const ME = 'c'.repeat(64)
const STRANGER = 'd'.repeat(64)

const member = (pubkey: string, role: GroupMember['role'] = 'member'): GroupMember => ({ pubkey, role })

describe('evaluateGroupSender', () => {
  const localMembers = [member(ADMIN, 'admin'), member(MEMBER), member(ME)]

  it('accetta un mittente membro corrente della lista locale', () => {
    expect(evaluateGroupSender(MEMBER, localMembers, ME)).toBe('accept')
    expect(evaluateGroupSender(ADMIN, localMembers, ME)).toBe('accept')
  })

  it('accetta sempre i propri eventi, anche se non siamo nella lista locale', () => {
    expect(evaluateGroupSender(ME, [member(ADMIN, 'admin')], ME)).toBe('accept')
  })

  it('accetta i propri eventi anche a lista vuota (self-copy sempre leggibili)', () => {
    expect(evaluateGroupSender(ME, [], ME)).toBe('accept')
  })

  it('defer se la member list locale non è ancora nota (vuota)', () => {
    expect(evaluateGroupSender(MEMBER, [], ME)).toBe('defer')
  })

  it('reject se la lista è nota e il mittente non è nella lista (ex-membro)', () => {
    expect(evaluateGroupSender(STRANGER, localMembers, ME)).toBe('reject')
  })

  it('senza myPubkey il mittente va comunque valutato sulla lista', () => {
    expect(evaluateGroupSender(MEMBER, localMembers)).toBe('accept')
    expect(evaluateGroupSender(STRANGER, localMembers)).toBe('reject')
  })
})

describe('initialMembersForInvite', () => {
  const declared = [member(ADMIN, 'admin'), member(MEMBER), member(STRANGER)]

  // Il fix F3 (fidarsi solo di {invitante, sé}) e' stato RIMOSSO: non proteggeva - 
  // bastava un secondo group_invite per far applicare la lista fabbricata, e
  // rompeva ogni gruppo nuovo, perche' il gate scartava i messaggi di tutti i
  // membri veri tranne l'invitante.
  it('gruppo nuovo: la lista dichiarata viene accettata intera', () => {
    expect(initialMembersForInvite(declared, ADMIN, ME)).toEqual(declared)
  })

  it('lista dichiarata assente (invito vecchio): bootstrap {invitante, sé}', () => {
    const members = initialMembersForInvite(null, ADMIN, ME)
    expect(members).toEqual([member(ADMIN, 'admin'), member(ME)])
  })

  it('lista dichiarata vuota: stesso bootstrap', () => {
    expect(initialMembersForInvite([], ADMIN, ME)).toEqual([member(ADMIN, 'admin'), member(ME)])
  })

  it('self-invite (nostro altro dispositivo): la lista dichiarata e la nostra', () => {
    const own = [member(ME, 'admin'), member(MEMBER)]
    expect(initialMembersForInvite(own, ME, ME)).toEqual(own)
  })

  it('self-invite senza lista dichiarata: fallback a {sé: admin}', () => {
    expect(initialMembersForInvite(null, ME, ME)).toEqual([member(ME, 'admin')])
    expect(initialMembersForInvite([], ME, ME)).toEqual([member(ME, 'admin')])
  })
})

describe('planMemberListReplace', () => {
  const rec = (pubkey: string, role: GroupMember['role'], addedAt: number) => ({ pubkey, role, addedAt })

  it('stale = membri locali non confermati dalla lista ricevuta (rimozione propagata)', () => {
    const current = [rec(ADMIN, 'admin', 100), rec(MEMBER, 'member', 200), rec(ME, 'member', 300)]
    const incoming = [rec(ADMIN, 'admin', 999), rec(ME, 'member', 999)]
    const { stale, merged } = planMemberListReplace(current, incoming)
    expect(stale).toEqual([rec(MEMBER, 'member', 200)])
    expect(merged.map(m => m.pubkey)).toEqual([ADMIN, ME])
  })

  it('i ruoli arrivano dalla lista ricevuta (è lei la fonte)', () => {
    const current = [rec(ADMIN, 'admin', 100), rec(MEMBER, 'member', 200)]
    const incoming = [rec(ADMIN, 'member', 999), rec(MEMBER, 'admin', 999)]
    const { merged } = planMemberListReplace(current, incoming)
    expect(merged.find(m => m.pubkey === ADMIN)?.role).toBe('member')
    expect(merged.find(m => m.pubkey === MEMBER)?.role).toBe('admin')
  })

  it('addedAt è preservato per i membri già presenti (la data di ingresso non si resetta)', () => {
    const current = [rec(ADMIN, 'admin', 100), rec(MEMBER, 'member', 200)]
    const incoming = [rec(ADMIN, 'admin', 999), rec(MEMBER, 'member', 999), rec(STRANGER, 'member', 999)]
    const { merged } = planMemberListReplace(current, incoming)
    expect(merged.find(m => m.pubkey === ADMIN)?.addedAt).toBe(100)
    expect(merged.find(m => m.pubkey === MEMBER)?.addedAt).toBe(200)
    // I membri NUOVI tengono l\'addedAt della lista ricevuta.
    expect(merged.find(m => m.pubkey === STRANGER)?.addedAt).toBe(999)
  })

  it('lista ricevuta vuota: tutti i locali sono stale, merged vuota', () => {
    const current = [rec(ADMIN, 'admin', 100), rec(MEMBER, 'member', 200)]
    const { stale, merged } = planMemberListReplace(current, [])
    expect(stale).toEqual(current)
    expect(merged).toEqual([])
  })
})

describe('shouldApplyReplaceable (anti-rollback F4)', () => {
  it('prima versione mai applicata → si applica', () => {
    expect(shouldApplyReplaceable(undefined, 1000)).toBe(true)
  })

  it('created_at strettamente maggiore dell\'ultimo applicato → si applica', () => {
    expect(shouldApplyReplaceable(1000, 1001)).toBe(true)
  })

  it('stesso created_at → NON si ri-applica (strettamente crescente)', () => {
    expect(shouldApplyReplaceable(1000, 1000)).toBe(false)
  })

  it('created_at più vecchio → rollback rifiutato', () => {
    expect(shouldApplyReplaceable(1000, 999)).toBe(false)
  })
})

// Anti-regressione (revert 6cbb581): la chiave di sync dei replaceable di
// gruppo è UNA per gruppo, senza componente autore. Con chiavi per-autore uno
// stato finale diverso a seconda dell'ordine di arrivo: un vecchio 39101 di B
// (con un membro rimosso) applicato DOPO la rimozione di A lo farebbe
// rientrare. Timeline unica = LWW cross-admin per created_at (NIP-01).
describe('groupReplaceableKey (timeline unica per gruppo)', () => {
  it('la chiave non contiene l\'autore: stesso gruppo+kind → stessa chiave', () => {
    expect(groupReplaceableKey('g1', 39101)).toBe('g1:39101')
    expect(groupReplaceableKey('g1', 39100)).toBe('g1:39100')
  })

  it('scenario replay cross-admin: vecchia lista di B dopo la rimozione di A → rifiutata', () => {
    // La chiave dell'evento di A e di quello di B è IDENTICA: l'ultimo applied
    // è condiviso tra gli admin e il replay di B è valutato contro A.
    const applied: Record<string, number> = {}
    const keyA = groupReplaceableKey('g1', 39101)
    const keyB = groupReplaceableKey('g1', 39101)
    expect(keyB).toBe(keyA)
    // A pubblica la lista SENZA il membro M a t=100 → applicata.
    expect(shouldApplyReplaceable(applied[keyA], 100)).toBe(true)
    applied[keyA] = 100
    // Un relay ri-serve un vecchio 39101 di B a t=50 (con M ancora dentro):
    // non strettamente più nuovo dell'ultimo applicato → replay rifiutato.
    expect(shouldApplyReplaceable(applied[keyB], 50)).toBe(false)
    // Un update legittimo futuro (di qualunque admin) torna ad applicarsi.
    expect(shouldApplyReplaceable(applied[keyB], 150)).toBe(true)
  })
})

// Integrazione del gate kind:39101 (ramo onEvent di ChatLayout): compone le
// funzioni pure ESATTAMENTE nell'ordine del codice, isFromAdmin → shouldApply
// (anti-rollback, chiave unica per gruppo) → replaceGroupMembers (replace-style)
// → markApplied, e asserisce lo STATO membri risultante, non solo la decisione
// booleana. Una regressione che riapplica una lista stale (chiavi per-autore) o
// che bypassa l'anti-rollback fallisce qui sul set membri finale, non passa
// inosservata come è successo con 6cbb581.
type MemberRec = { pubkey: string; role: GroupMember['role']; addedAt: number }
interface GroupState { members: MemberRec[]; applied: Record<string, number> }
type ApplyResult = 'applied' | 'rejected-not-admin' | 'rejected-rollback'

// event.members = lista AUTORITATIVA dichiarata dal publisher (stato completo).
function applyMemberListEvent(
  state: GroupState,
  groupId: string,
  event: { pubkey: string; created_at: number; members: MemberRec[] }
): ApplyResult {
  // 1. Solo un admin della lista LOCALE può riscrivere la membership.
  const isFromAdmin = state.members.some(m => m.pubkey === event.pubkey && m.role === 'admin')
  if (!isFromAdmin) return 'rejected-not-admin'
  // 2. Anti-rollback: chiave UNICA per gruppo (timeline LWW cross-admin).
  const key = groupReplaceableKey(groupId, 39101)
  if (!shouldApplyReplaceable(state.applied[key], event.created_at)) return 'rejected-rollback'
  // 3. Replace-style: la lista dell'admin è lo stato completo.
  const { merged } = planMemberListReplace(state.members, event.members)
  state.members = merged
  // 4. Segna applicata solo dopo l'adozione.
  state.applied[key] = event.created_at
  return 'applied'
}

describe('gate kind:39101, stato risultante (anti-rollback + replace-style)', () => {
  const M = 'e'.repeat(64) // membro poi rimosso
  const N = 'f'.repeat(64) // nuovo membro aggiunto più tardi
  const rec = (pubkey: string, role: GroupMember['role'], addedAt = 1): MemberRec => ({ pubkey, role, addedAt })
  const pubkeys = (s: GroupState) => s.members.map(m => m.pubkey).sort()

  // Gruppo multi-admin: A e B entrambi admin, M membro, noi (ME) membri.
  const freshState = (): GroupState => ({
    members: [rec(ADMIN, 'admin'), rec(MEMBER, 'admin'), rec(M, 'member'), rec(ME, 'member')],
    applied: {},
  })

  it('replay di una vecchia lista di B non riporta dentro M rimosso da A', () => {
    const state = freshState()
    // A rimuove M a t=100: lista completa senza M.
    expect(applyMemberListEvent(state, 'g1', {
      pubkey: ADMIN, created_at: 100,
      members: [rec(ADMIN, 'admin'), rec(MEMBER, 'admin'), rec(ME, 'member')],
    })).toBe('applied')
    expect(state.members.some(m => m.pubkey === M)).toBe(false)
    // Relay ri-serve un vecchio 39101 di B (t=50) che conteneva ancora M.
    expect(applyMemberListEvent(state, 'g1', {
      pubkey: MEMBER, created_at: 50,
      members: [rec(ADMIN, 'admin'), rec(MEMBER, 'admin'), rec(M, 'member'), rec(ME, 'member')],
    })).toBe('rejected-rollback')
    // M resta fuori: la rimozione NON è stata annullata dal replay.
    expect(state.members.some(m => m.pubkey === M)).toBe(false)
    expect(pubkeys(state)).toEqual([ADMIN, ME, MEMBER].sort())
  })

  it('LWW cross-admin: un update più recente di un secondo admin si applica', () => {
    const state = freshState()
    applyMemberListEvent(state, 'g1', {
      pubkey: ADMIN, created_at: 100,
      members: [rec(ADMIN, 'admin'), rec(MEMBER, 'admin'), rec(ME, 'member')],
    })
    // B (altro admin) aggiunge N a t=150 > 100 → applicato, timeline non congelata.
    expect(applyMemberListEvent(state, 'g1', {
      pubkey: MEMBER, created_at: 150,
      members: [rec(ADMIN, 'admin'), rec(MEMBER, 'admin'), rec(ME, 'member'), rec(N, 'member')],
    })).toBe('applied')
    expect(state.members.some(m => m.pubkey === N)).toBe(true)
  })

  it('un non-admin non può riscrivere la member list', () => {
    const state = freshState()
    // M (semplice membro) prova a rimuovere A → rifiutato prima dell\'anti-rollback.
    expect(applyMemberListEvent(state, 'g1', {
      pubkey: M, created_at: 200,
      members: [rec(M, 'admin'), rec(ME, 'member')],
    })).toBe('rejected-not-admin')
    expect(pubkeys(state)).toEqual([ADMIN, M, ME, MEMBER].sort())
  })

  it('addedAt dei membri che restano è preservato attraverso un replace applicato', () => {
    const state: GroupState = {
      members: [rec(ADMIN, 'admin', 10), rec(MEMBER, 'admin', 20), rec(ME, 'member', 30)],
      applied: {},
    }
    applyMemberListEvent(state, 'g1', {
      pubkey: ADMIN, created_at: 100,
      members: [rec(ADMIN, 'admin', 999), rec(ME, 'member', 999), rec(N, 'member', 999)],
    })
    expect(state.members.find(m => m.pubkey === ME)?.addedAt).toBe(30)
    expect(state.members.find(m => m.pubkey === N)?.addedAt).toBe(999)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// FL-03 e FL-12, audit 2026-09-21.
//
// Il buco: il ramo `group_invite` (Tipo A) accetta la lista dichiarata dallo
// sconosciuto INTERA e, poiché il bootstrap rende admin chi è elencato come tale,
// l'attaccante ottiene autorità durevole su un gruppo iniettato con un solo DM;
// il ramo di aggiornamento poi accettava qualsiasi lista da un admin noto SENZA
// confronto di recency, quindi un vecchio invito replicato riammette un membro
// rimosso e il client ricomincia a incapsulare verso di lui.
//
// Il fix NON tronca la lista (lezione di F3: rompeva la consegna). Separa
// l'IDENTITÀ (la lista serve per far arrivare i messaggi) dall'AUTORITÀ (nessun
// admin dichiarato conta finché il titolare non conferma), e mette il roster su
// una sola timeline monotona.
describe('planInviteBootstrap (FL-03: identità ≠ autorità)', () => {
  const declared = [member(STRANGER, 'admin'), member(MEMBER), member(ME)]

  it('invito da SCONOSCIUTO: lista dichiarata intera ma gruppo NON confermato', () => {
    const plan = planInviteBootstrap({
      declared, inviterPubkey: STRANGER, myPubkey: ME, inviterIsKnownContact: false,
    })
    // Anti-F3: nessun troncamento, la consegna dei messaggi resta intatta.
    expect(plan.members).toEqual(declared)
    // Anti-FL-03: ma nessun ruolo dichiarato è una nomina finché non confermiamo.
    expect(plan.confirmed).toBe(false)
    expect(plan.membersProvisional).toBe(false)
  })

  it('invito da un CONTATTO noto: confermato, zero frizione per l utente', () => {
    const plan = planInviteBootstrap({
      declared, inviterPubkey: ADMIN, myPubkey: ME, inviterIsKnownContact: true,
    })
    expect(plan.confirmed).toBe(true)
    expect(plan.members).toEqual(declared)
  })

  it('self-invite (nostro altro dispositivo): confermato per costruzione', () => {
    const plan = planInviteBootstrap({
      declared, inviterPubkey: ME, myPubkey: ME, inviterIsKnownContact: false,
    })
    expect(plan.confirmed).toBe(true)
  })

  it('invito senza lista (formato vecchio): bootstrap {invitante, sé} e lista provvisoria', () => {
    const plan = planInviteBootstrap({
      declared: null, inviterPubkey: ADMIN, myPubkey: ME, inviterIsKnownContact: true,
    })
    expect(plan.members).toEqual([member(ADMIN, 'admin'), member(ME)])
    expect(plan.membersProvisional).toBe(true)
    expect(plan.confirmed).toBe(true)
  })
})

describe('canApplyRosterUpdate (FL-03 autorità + FL-12 anti-replay)', () => {
  const declared = [member(STRANGER, 'admin'), member(ME)]
  const base = {
    senderPubkey: STRANGER,
    members: declared,
    incomingCreatedAt: 100,
    lastAppliedCreatedAt: undefined as number | undefined,
    payloadDeclaresVersion: true,
  }

  it('FL-03: in un gruppo non confermato un admin DICHIARATO non riscrive il roster', () => {
    expect(canApplyRosterUpdate({ ...base, groupConfirmed: false }))
      .toEqual({ apply: false, reason: 'group-unconfirmed' })
  })

  it('gruppo confermato + mittente admin → si applica', () => {
    expect(canApplyRosterUpdate({ ...base, groupConfirmed: true })).toEqual({ apply: true })
  })

  it('gruppo confermato + mittente non admin → anti-spoofing come prima del fix', () => {
    expect(canApplyRosterUpdate({ ...base, senderPubkey: MEMBER, groupConfirmed: true }))
      .toEqual({ apply: false, reason: 'not-admin' })
  })

  it('FL-12: replay di un payload non più nuovo → rifiutato (uguale e più vecchio)', () => {
    expect(canApplyRosterUpdate({ ...base, groupConfirmed: true, incomingCreatedAt: 100, lastAppliedCreatedAt: 100 }))
      .toEqual({ apply: false, reason: 'stale-roster' })
    expect(canApplyRosterUpdate({ ...base, groupConfirmed: true, incomingCreatedAt: 99, lastAppliedCreatedAt: 100 }))
      .toEqual({ apply: false, reason: 'stale-roster' })
  })

  it('FL-12: update legittimo più recente → applicato (timeline non congelata)', () => {
    expect(canApplyRosterUpdate({ ...base, groupConfirmed: true, incomingCreatedAt: 101, lastAppliedCreatedAt: 100 }))
      .toEqual({ apply: true })
  })

  it('finestra di migrazione: payload senza versione si applica (client non aggiornati)', () => {
    expect(canApplyRosterUpdate({
      ...base, groupConfirmed: true, payloadDeclaresVersion: false, requireVersion: false,
    })).toEqual({ apply: true })
  })


  it('anche un invito legacy è rifiutato se non supera la baseline', () => {
    for (const incomingCreatedAt of [99, 100]) {
      expect(canApplyRosterUpdate({
        ...base, groupConfirmed: true, payloadDeclaresVersion: false,
        incomingCreatedAt, lastAppliedCreatedAt: 100,
      })).toEqual({ apply: false, reason: 'stale-roster' })
    }
    expect(canApplyRosterUpdate({
      ...base, groupConfirmed: true, payloadDeclaresVersion: false,
      incomingCreatedAt: 101, lastAppliedCreatedAt: 100,
    })).toEqual({ apply: true })
  })

  it('post-migrazione: payload senza versione rifiutato', () => {
    expect(canApplyRosterUpdate({
      ...base, groupConfirmed: true, payloadDeclaresVersion: false, requireVersion: true,
    })).toEqual({ apply: false, reason: 'unversioned-roster' })
  })

  it('scenario completo: il gruppo iniettato non diventa base d appoggio per consolidarsi', () => {
    // Lo sconosciuto si dichiara admin nell'invito e prova SUBITO DOPO a
    // riscrivere il roster (il "secondo group_invite" che rendeva inutile il fix
    // F3). Prima di questo fix passava; ora il gruppo è non confermato e nessuno
    // ha autorità.
    const plan = planInviteBootstrap({
      declared: [member(STRANGER, 'admin'), member(ME)],
      inviterPubkey: STRANGER, myPubkey: ME, inviterIsKnownContact: false,
    })
    expect(canApplyRosterUpdate({
      senderPubkey: STRANGER,
      members: plan.members,
      groupConfirmed: plan.confirmed,
      incomingCreatedAt: 200,
      lastAppliedCreatedAt: undefined,
      payloadDeclaresVersion: true,
    })).toEqual({ apply: false, reason: 'group-unconfirmed' })

    // Dopo la conferma ESPLICITA dell'utente (o se l'invitante era un contatto),
    // l'admin vero torna a poter aggiornare: il fix non blocca il caso legittimo.
    expect(canApplyRosterUpdate({
      senderPubkey: STRANGER,
      members: plan.members,
      groupConfirmed: true,
      incomingCreatedAt: 200,
      lastAppliedCreatedAt: undefined,
      payloadDeclaresVersion: true,
    })).toEqual({ apply: true })
  })
})
