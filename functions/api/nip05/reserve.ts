// POST /api/nip05/reserve — prenotazione a tempo di un nome NIP-05.
// Spec: "PROGETTO-NIP05-FLECTOS.md" §5, §7.2, §8.
//
// Flusso: verifica NIP-98 (firma del titolare) -> valida nome/charset/riservati
// -> verifica unicità -> crea entry `pending` con reserved_until = now + TTL ->
// (placeholder invoice LNURL: il provider Lightning è ancora da scegliere, §11).
// Al pagamento, ln-webhook porterà la entry in `active`.

import { getName, consumeAuthEvent, nowSec, type Env, type Tier } from '../../lib/db'
import { normalizeName, validateName, isValidPubkeyHex } from '../../lib/names'
import { verifyNip98 } from '../../lib/nip98'
import { phoenixdConfigured, phoenixd, priceForTier } from '../../lib/lightning'
import { buildExternalId } from '../../lib/pay/externalId'
import { checkAndRecordRate, clientIp, posInt } from '../../lib/ratelimit'

// TTL della prenotazione. ~15 min: andrà allineato alla scadenza dell'invoice
// LNURL quando si sceglie il provider (nodo aperto §12).
const RESERVE_TTL_SEC = 15 * 60

const VALID_TIERS: ReadonlySet<string> = new Set<Tier>(['1y', '5y', 'lifetime'])

interface ReserveBody {
  name?: unknown
  pubkey_hex?: unknown
  tier?: unknown
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function err(code: string, message: string, status: number): Response {
  return json({ error: code, message }, status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  // Body grezzo: serve sia per l'hash NIP-98 (tag payload) sia per il parse.
  const rawBody = await request.text()

  let parsed: ReserveBody
  try {
    parsed = JSON.parse(rawBody) as ReserveBody
  } catch {
    return err('bad_body', 'Body JSON non valido.', 400)
  }

  // --- validazione campi -----------------------------------------------------
  if (typeof parsed.name !== 'string' || typeof parsed.pubkey_hex !== 'string') {
    return err('bad_body', 'Campi "name" e "pubkey_hex" obbligatori.', 400)
  }
  if (typeof parsed.tier !== 'string' || !VALID_TIERS.has(parsed.tier)) {
    return err('bad_tier', 'Tier non valido (atteso 1y | 5y | lifetime).', 422)
  }
  const tier = parsed.tier as Tier

  const pubkey = parsed.pubkey_hex.toLowerCase()
  if (!isValidPubkeyHex(pubkey)) {
    return err('bad_pubkey', 'pubkey_hex deve essere hex lowercase di 64 caratteri.', 422)
  }

  const name = normalizeName(parsed.name)
  const nameCheck = validateName(name)
  if (!nameCheck.ok) {
    // reserved -> 409 (conflitto di policy); errori di formato -> 422.
    const status = nameCheck.code === 'reserved' ? 409 : 422
    return err(`name_${nameCheck.code}`, nameCheck.message, status)
  }

  // --- firma NIP-98 (prova di possesso della pubkey) -------------------------
  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) {
    return err(`auth_${auth.code}`, auth.message, 401)
  }
  // La firma deve provenire ESATTAMENTE dalla pubkey che si vuole registrare.
  if (auth.pubkey !== pubkey) {
    return err('auth_pubkey_mismatch', 'La firma non corrisponde alla pubkey indicata.', 401)
  }

  // Anti-replay: la firma vale una volta sola.
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) {
    return err('auth_replay', 'Evento di auth già utilizzato.', 401)
  }

  // Freno allo squatting. Ogni prenotazione blocca il nome per TUTTI per 15
  // minuti (RESERVE_TTL_SEC) ed è ri-armabile all'infinito: senza un tetto, con
  // chiavi gratuite un intero insieme di nomi diventa permanentemente
  // inutilizzabile al solo costo di firmare. Ogni tentativo crea anche una
  // invoice su phoenixd, quindi il limite copre due abusi con una regola sola.
  //
  // Due soggetti perché uno solo si aggira: la pubkey si rigenera in un
  // millisecondo, l'IP no (e viceversa dietro NAT).
  const limiti = [
    { bucket: 'nip05_reserve_pk', subject: pubkey, max: posInt(env.NIP05_RESERVE_MAX, 10), windowSec: posInt(env.NIP05_RESERVE_WINDOW_SEC, 3600) },
    { bucket: 'nip05_reserve_ip', subject: clientIp(request), max: posInt(env.NIP05_RESERVE_IP_MAX, 30), windowSec: posInt(env.NIP05_RESERVE_WINDOW_SEC, 3600) },
  ]
  for (const limite of limiti) {
    if (!(await checkAndRecordRate(env.DB, limite, now))) {
      return err('rate_limited', 'Troppe prenotazioni, riprova più tardi.', 429)
    }
  }

  // Tetto ai `pending` CONTEMPORANEI della stessa pubkey: il rate-limit conta gli
  // eventi nella finestra, questo conta i nomi tenuti in ostaggio adesso.
  const pendenti = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM names WHERE pubkey_hex = ? AND status = 'pending' AND reserved_until > ?",
  )
    .bind(pubkey, now)
    .first<{ n: number }>()
  if ((pendenti?.n ?? 0) >= posInt(env.NIP05_PENDING_MAX, 3)) {
    return err(
      'too_many_pending',
      'Hai troppe prenotazioni in attesa di pagamento: completane una o aspetta che scadano.',
      429,
    )
  }

  // --- unicità / stato corrente del nome -------------------------------------
  // Un nome è ri-prenotabile in tre casi:
  //  - pending con TTL di prenotazione scaduto (chiunque);
  //  - revoked dentro la finestra di reclaim → solo il titolare originale;
  //  - revoked con finestra scaduta → chiunque (il cron lo libererà comunque).
  const existing = await getName(env.DB, name)
  if (existing) {
    const reclaimablePending =
      existing.status === 'pending' &&
      (existing.reserved_until === null || existing.reserved_until <= now)
    const revokedOwnerWindow =
      existing.status === 'revoked' &&
      existing.grace_until !== null &&
      existing.grace_until > now &&
      existing.pubkey_hex === pubkey
    const revokedFreed =
      existing.status === 'revoked' &&
      existing.grace_until !== null &&
      existing.grace_until <= now
    if (!reclaimablePending && !revokedOwnerWindow && !revokedFreed) {
      return err('name_taken', 'Questo nome è già registrato o prenotato.', 409)
    }
  }

  // --- crea/aggiorna la prenotazione -----------------------------------------
  const reservedUntil = now + RESERVE_TTL_SEC

  // Invoice: phoenixd se configurato, altrimenti stub (finché il tunnel non è su).
  const cfg = phoenixdConfigured(env)
  let invoiceId: string
  let payment: Record<string, unknown>
  if (cfg) {
    try {
      const origin = new URL(request.url).origin
      const inv = await phoenixd(cfg).createInvoice({
        amountSat: priceForTier(tier),
        description: `Flectos NIP-05 ${name}@flectos.com (${tier})`,
        externalId: buildExternalId({ service: 'nip05', name, tier }),
        webhookUrl: `${origin}/api/nip05/ln-webhook`,
        expirySeconds: RESERVE_TTL_SEC,
      })
      invoiceId = inv.paymentHash
      payment = { provider: 'phoenixd', bolt11: inv.bolt11, amount_sat: inv.amountSat, payment_hash: inv.paymentHash }
    } catch {
      return err('ln_unavailable', 'Pagamento momentaneamente non disponibile, riprova tra poco.', 503)
    }
  } else {
    invoiceId = `stub_${crypto.randomUUID()}`
    payment = { provider: 'stub', invoice_id: invoiceId, note: 'Lightning non ancora configurato.' }
  }

  if (!existing) {
    await env.DB.prepare(
      `INSERT INTO names (name, pubkey_hex, status, tier, created_at, updated_at, reserved_until, invoice_id)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)`,
    )
      .bind(name, pubkey, tier, now, now, reservedUntil, invoiceId)
      .run()
  } else {
    // Sovrascrive una entry ri-prenotabile (pending scaduto o revoked liberato/
    // reclaim del titolare): nuova pubkey/tier/TTL, ripulisce stato e revoca.
    // La ri-prenotabilità è già stata validata sopra → niente guard su status.
    await env.DB.prepare(
      `UPDATE names
         SET pubkey_hex = ?, status = 'pending', tier = ?, updated_at = ?,
             reserved_until = ?, invoice_id = ?, expires_at = NULL, grace_until = NULL,
             revoked_reason = NULL
       WHERE name = ?`,
    )
      .bind(pubkey, tier, now, reservedUntil, invoiceId, name)
      .run()
  }

  return json(
    {
      name,
      status: 'pending',
      tier,
      reserved_until: reservedUntil,
      payment,
    },
    201,
  )
}
