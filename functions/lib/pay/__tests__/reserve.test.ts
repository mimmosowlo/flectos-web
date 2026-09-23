// La decisione PURA di reserve (FL-02). Nessun DB, nessuna rete: dato lo stato
// della riga e l'esito della verifica sull'invoice pendente, cosa si fa.
//
// Le invarianti che questi test bloccano sono tre, e sono tutte di denaro o di
// usabilità:
//  - pending con invoice viva e non pagata -> STESSA invoice (idempotenza);
//  - pending con invoice pagata -> mai sovrascritta (i sats sono incassati);
//  - il conio avviene solo quando la verifica ha detto che la vecchia invoice
//    non è pagata.
import { describe, it, expect } from 'vitest'
import { planEntitlementReserve, prenotazioneViva } from '../entitlement'
import type { EntitlementRow } from '../entitlement'

const NOW = 1_700_000_000
const HASH = 'b'.repeat(64)
const BOLT11 = 'lnbc1vecchia'

function row(over: Partial<EntitlementRow>): EntitlementRow {
  return {
    pubkey_hex: 'a'.repeat(64),
    service: 'blossom',
    tier: '2gb_1y',
    status: 'pending',
    paid_until: null,
    grace_until: null,
    invoice_id: HASH,
    bolt11: BOLT11,
    payment_ref: null,
    reserved_until: NOW + 600,
    reminded_stage: null,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  }
}

const NON_PAGATA = { settled: false, paid: false }

describe('planEntitlementReserve, riuso (idempotenza)', () => {
  it('pending con invoice viva e non pagata -> riusa la STESSA invoice', () => {
    const r = planEntitlementReserve(row({}), NOW, NON_PAGATA)
    expect(r).toEqual({ kind: 'reuse', invoiceId: HASH, bolt11: BOLT11, reservedUntil: NOW + 600 })
  })

  it('riuso anche a un secondo dalla scadenza (basta che sia nel futuro)', () => {
    const r = planEntitlementReserve(row({ reserved_until: NOW + 1 }), NOW, NON_PAGATA)
    expect(r.kind).toBe('reuse')
  })

  it('senza bolt11 da ri-mostrare non si riusa: il client non avrebbe il QR', () => {
    expect(planEntitlementReserve(row({ bolt11: null }), NOW, NON_PAGATA).kind).toBe('mint')
  })
})

describe('planEntitlementReserve, invoice pagata', () => {
  it('pending pagata ma non accreditata -> paid_uncredited, nessun conio', () => {
    const r = planEntitlementReserve(row({}), NOW, { settled: false, paid: true })
    expect(r).toEqual({ kind: 'paid_uncredited', invoiceId: HASH })
  })

  it('pending appena attivata dal settle -> already_active', () => {
    expect(planEntitlementReserve(row({}), NOW, { settled: true, paid: true }).kind).toBe('already_active')
  })

  it('ancora pagata_uncredited anche con TTL scaduto: non si sovrascrive mai', () => {
    const r = planEntitlementReserve(row({ reserved_until: NOW - 1 }), NOW, { settled: false, paid: true })
    expect(r.kind).toBe('paid_uncredited')
  })
})

describe('planEntitlementReserve, conio', () => {
  it('nessuna riga -> mint', () => {
    expect(planEntitlementReserve(null, NOW, NON_PAGATA).kind).toBe('mint')
  })

  it('pending con TTL scaduto e non pagata -> mint (la vecchia invoice è scaduta)', () => {
    expect(planEntitlementReserve(row({ reserved_until: NOW - 1 }), NOW, NON_PAGATA).kind).toBe('mint')
  })

  it('pending senza invoice_id -> mint', () => {
    expect(planEntitlementReserve(row({ invoice_id: null }), NOW, NON_PAGATA).kind).toBe('mint')
  })

  it('expired -> mint', () => {
    expect(planEntitlementReserve(row({ status: 'expired', invoice_id: null }), NOW, NON_PAGATA).kind).toBe('mint')
  })

  it('active/grace -> already_active (difensivo, l\'endpoint risponde 409 prima)', () => {
    expect(planEntitlementReserve(row({ status: 'active' }), NOW, NON_PAGATA).kind).toBe('already_active')
    expect(planEntitlementReserve(row({ status: 'grace' }), NOW, NON_PAGATA).kind).toBe('already_active')
  })
})

// Il freno dell'endpoint si consuma in base a `prenotazioneViva`, non in base a
// quello che succederà: la proprietà che deve valere è che una prenotazione viva
// NON possa mai finire in un conio. Se cadesse, o il freno torna a mordere il
// riuso (bloccando chi ricarica la pagina) o — peggio — una richiesta conia senza
// passare dal tetto.
//
// Il test enumera gli stati invece di fidarsi di due esempi: le condizioni sono
// sei (`status`, `invoice_id`, `reserved_until`, `bolt11` e i tre esiti del
// settle), e l'errore da evitare è proprio una combinazione dimenticata.
describe('prenotazioneViva copre esattamente il riuso (FL-02)', () => {
  const checks = [NON_PAGATA, { settled: false, paid: true }, { settled: true, paid: true }]
  const righe: (EntitlementRow | null)[] = []
  for (const status of ['pending', 'active', 'grace', 'expired'] as const) {
    for (const invoice_id of [HASH, null]) {
      for (const reserved_until of [NOW + 600, NOW - 1, null]) {
        for (const bolt11 of [BOLT11, null]) {
          righe.push(row({ status, invoice_id, reserved_until, bolt11 }))
        }
      }
    }
  }
  righe.push(null)

  it('una prenotazione viva non conia MAI, con nessun esito del settle', () => {
    let vive = 0
    for (const r of righe) {
      if (!prenotazioneViva(r, NOW)) continue
      vive++
      for (const check of checks) {
        const esito = planEntitlementReserve(r, NOW, check)
        expect(
          esito.kind,
          `una prenotazione viva è finita in '${esito.kind}': il freno sul conio non la copre più`,
        ).not.toBe('mint')
      }
    }
    // Anti-vacuità: se `prenotazioneViva` rispondesse sempre false, il ciclo non
    // guarderebbe niente e il test sarebbe verde senza aver verificato nulla.
    expect(vive).toBeGreaterThan(0)
  })

  it('quando si conia, la prenotazione NON è viva', () => {
    let coni = 0
    for (const r of righe) {
      for (const check of checks) {
        if (planEntitlementReserve(r, NOW, check).kind !== 'mint') continue
        coni++
        expect(
          prenotazioneViva(r, NOW),
          'si conia con una prenotazione viva: il tetto sul conio verrebbe saltato',
        ).toBe(false)
      }
    }
    expect(coni).toBeGreaterThan(0)
  })

  it('la condizione di "viva" è quella del riuso: pendente, con invoice, non scaduta, con bolt11', () => {
    expect(prenotazioneViva(row({}), NOW)).toBe(true)
    expect(prenotazioneViva(row({ reserved_until: NOW - 1 }), NOW)).toBe(false)
    expect(prenotazioneViva(row({ reserved_until: null }), NOW)).toBe(false)
    expect(prenotazioneViva(row({ bolt11: null }), NOW)).toBe(false)
    expect(prenotazioneViva(row({ invoice_id: null }), NOW)).toBe(false)
    expect(prenotazioneViva(row({ status: 'expired' }), NOW)).toBe(false)
    expect(prenotazioneViva(row({ status: 'active' }), NOW)).toBe(false)
    expect(prenotazioneViva(null, NOW)).toBe(false)
    // A un secondo dalla scadenza è viva: lo stesso confine del riuso.
    expect(prenotazioneViva(row({ reserved_until: NOW + 1 }), NOW)).toBe(true)
  })
})
