// POST|DELETE /api/push/register, registra/rimuove una subscription Web Push per
// il gateway (Fase 3). Firmato NIP-98. In v1 il push è GRATIS per tutti (Web Push
// non ha costi terzi): nessun gate entitlement. Spec: design interno Fase 3 §3.1.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { checkAndRecordRate, clientIp } from '../../lib/ratelimit'
import { verifyNip98 } from '../../lib/nip98'
import { parsePushRelays } from '../../lib/push/relays'
import { parsePushSubscription, type PushSubscriptionInput } from '../../lib/push/subscription'
import { FCM_PREFIX, parseFcmToken } from '../../lib/push/fcm'
import { getFcmConfig } from '../../lib/push/tick'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

/** Dispositivi conservati per identità; i più vecchi oltre il tetto si tolgono. */
export const MAX_DEVICES_PER_PUBKEY = 16

/** Registrazioni all'ora: per IP (il tetto vero) e per identità. */
const PUSH_REGISTER_IP_MAX = 60
const PUSH_REGISTER_PUBKEY_MAX = 20

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }
  // Due forme: la PushSubscription del browser (e di UnifiedPush, che e' Web
  // Push anche lui) oppure il token FCM dell'app Android Play. Il token diventa
  // l'endpoint `fcm:<token>`; le chiavi Web Push non servono e restano vuote.
  const fcmField = (parsed as { fcm?: unknown } | null)?.fcm
  let sub: PushSubscriptionInput | null
  if (fcmField !== undefined) {
    const token = parseFcmToken((fcmField as { token?: unknown } | null)?.token)
    if (!token) return err(CODICI.PUSH_SUBSCRIPTION_INVALID, 422)
    // Senza service account la sveglia non partirebbe mai: meglio dirlo subito,
    // cosi' l'app propone UnifiedPush o la connessione diretta.
    if (!getFcmConfig(env)) return err(CODICI.PUSH_FCM_NOT_CONFIGURED, 503)
    sub = { endpoint: FCM_PREFIX + token, p256dh: '', auth: '' }
  } else {
    sub = parsePushSubscription(parsed)
  }
  if (!sub) return err(CODICI.PUSH_SUBSCRIPTION_INVALID, 422)

  const declared = (parsed as { relays?: unknown }).relays
  // I client precedenti possono ancora registrare Web Push, ma non autorizzano
  // alcun polling esterno. Solo uno snapshot esplicito abilita quel percorso.
  const relays = declared === undefined ? null : parsePushRelays(declared)
  if (declared !== undefined && !relays) return err(CODICI.PUSH_SUBSCRIPTION_INVALID, 422)

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) return err(auth.code, 401, auth.dettaglio)
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return err(CODICI.AUTH_REPLAY, 401)

  // Freno anti-abuso (audit 2026-12-05, W-SEC-3). Le chiavi Nostr sono gratis,
  // quindi il limite per pubkey da solo non ferma niente: quello per IP è il
  // vero tetto. Senza, chiunque poteva riempire push_subs di endpoint lenti e
  // consumare il budget di tempo del tick, che è globale e serve a tutti.
  // Un uso reale registra un dispositivo ogni tanto: i numeri sono larghi.
  const perIp = await checkAndRecordRate(env.DB, {
    bucket: 'push_register_ip', subject: clientIp(request),
    max: PUSH_REGISTER_IP_MAX, windowSec: 3600,
  }, now)
  const perChiave = perIp && await checkAndRecordRate(env.DB, {
    bucket: 'push_register', subject: auth.pubkey,
    max: PUSH_REGISTER_PUBKEY_MAX, windowSec: 3600,
  }, now)
  if (!perIp || !perChiave) return err(CODICI.PUSH_REGISTER_RATE_LIMITED, 429)

  // `exclusive` (default true): questo endpoint notifica SOLO l'identità che si è
  // appena registrata. È il default perché un endpoint è un dispositivo: legarlo a
  // più pubkey direbbe al gateway che quelle identità sono la stessa persona,
  // proprio la correlazione che il multi-account serve a evitare. Chi la accetta in
  // cambio della comodità passa exclusive:false (impostazione esplicita nell'app,
  // con l'avviso).
  //
  // FL-50 (audit 2026-09-21): la pulizia delle associazioni precedenti NON è più
  // una DELETE di righe altrui. Qui c'era
  //   DELETE FROM push_subs WHERE endpoint = ? AND pubkey_hex != ?
  // e la giustificazione era che l'endpoint è una URL capability, quindi conoscerlo
  // implica possedere quella subscription. Il punto debole è che la decisione si
  // basava su un valore fornito dal RICHIEDENTE, non su una prova di proprietà
  // legata alla firma: chi conosceva, indovinava o intercettava un endpoint poteva
  // cancellare la subscription altrui senza possederne la chiave.
  //
  // Ora la DELETE tocca SOLO righe della pubkey firmata. Il vincolo "un endpoint =
  // una identità" resta raggiungibile, ma è un'azione ESPLICITA del client: quando
  // l'utente disattiva le notifiche o esce dall'identità, il client chiama la
  // deregistrazione (DELETE firmato, vedi unsubscribeFromPush/deregisterPushFromGateway
  // nel client web) mentre la chiave di quell'identità è ancora disponibile.
  // `exclusive` resta nel payload e nella risposta, con la forma invariata, solo
  // come intenzione dichiarata dal client: il server non tocca più registrazioni
  // che non siano della pubkey che ha firmato.
  //
  // L'upsert conserva seen_ids: aggiornare le chiavi o lo snapshot dei relay
  // non deve rendere nuovi messaggi già notificati. Non occorre cancellare e
  // ricreare la stessa coppia (pubkey, endpoint).
  const exclusive = (parsed as { exclusive?: unknown }).exclusive !== false

  await env.DB.prepare(
    'INSERT INTO push_subs (pubkey_hex, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) ' +
      // created_at = ultima registrazione: è il segno che il dispositivo è vivo,
      // e decide chi resta quando si supera il tetto qui sotto.
      'ON CONFLICT(pubkey_hex, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at',
  )
    .bind(auth.pubkey, sub.endpoint, sub.p256dh, sub.auth, now)
    .run()

  // Tetto ai dispositivi per identità: oltre MAX_DEVICES_PER_PUBKEY si tolgono i
  // più vecchi. Un telefono cambiato o un browser reinstallato lasciano righe
  // orfane che nessuno cancella finché il push non torna 410: senza tetto, una
  // sola chiave poteva accumularne quante voleva (W-SEC-3).
  //
  // Chi resta: sempre il dispositivo che si sta registrando adesso, poi quelli
  // con l'attività più recente (ultima registrazione o ultimo push ricevuto).
  // Prima contava la PRIMA registrazione: il telefono usato ogni giorno, ma
  // registrato mesi fa, usciva prima di sedici browser abbandonati, e a parità
  // di secondo poteva uscire perfino quello appena registrato.
  await env.DB.prepare(
    `DELETE FROM push_subs WHERE pubkey_hex = ? AND endpoint NOT IN (
       SELECT endpoint FROM push_subs WHERE pubkey_hex = ?
       ORDER BY (endpoint = ?) DESC, MAX(COALESCE(last_push_at, 0), created_at) DESC, endpoint LIMIT ?)`,
  ).bind(auth.pubkey, auth.pubkey, sub.endpoint, MAX_DEVICES_PER_PUBKEY).run()

  if (relays) {
    await env.DB.prepare(
      'INSERT INTO push_relay_snapshots (pubkey_hex, relays_json, updated_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT(pubkey_hex) DO UPDATE SET relays_json=excluded.relays_json, updated_at=excluded.updated_at',
    ).bind(auth.pubkey, JSON.stringify(relays), now).run()
  }
  return json({ ok: true, exclusive }, 201)
}

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  let parsed: { endpoint?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }
  if (typeof parsed.endpoint !== 'string') return err(CODICI.REQUEST_ENDPOINT_REQUIRED, 422)

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'DELETE', rawBody, now)
  if (!auth.ok) return err(auth.code, 401, auth.dettaglio)
  // Monouso anche qui (FL-24): il POST lo era, il DELETE no, e la disiscrizione
  // non è meno definitiva di una revoca di nome — un header catturato poteva
  // spegnere le notifiche di un altro dispositivo entro i 60s di freschezza.
  // La guardia `authMonouso.test.ts` verifica che TUTTI gli handler firmati
  // consumino l'evento, così il prossimo endpoint non nasce fail-open.
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return err(CODICI.AUTH_REPLAY, 401)

  await env.DB.prepare('DELETE FROM push_subs WHERE pubkey_hex = ? AND endpoint = ?')
    .bind(auth.pubkey, parsed.endpoint)
    .run()

  return json({ ok: true }, 200)
}
