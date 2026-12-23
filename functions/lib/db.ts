// Helper D1 per la tabella `names`. Spec: "PROGETTO-NIP05-FLECTOS.md" §6.
// Tipi e query centralizzati così gli endpoint non duplicano SQL/colonne.

export interface Env {
  // Binding D1: configurato dal dashboard Pages (Settings → Bindings), nome "DB",
  // su Production E Preview (sono ambienti separati).
  DB: D1Database
  // Binding R2 per i blob Blossom (Fase 1). I byte dei blob E2EE vivono qui;
  // D1 tiene solo proprietà/quota. Come DB, va aggiunto anche dal dashboard Pages
  // su Production E Preview. Opzionale nel tipo: gli endpoint Blossom rispondono
  // 503 se assente (finché il bucket non è configurato).
  BLOSSOM_BUCKET?: R2Bucket
  // Binding R2 dedicato alle release Android direct (directPlay / directFoss)
  // per la pagina non indicizzata /beta e il self-updater in-app. Separato da
  // BLOSSOM_BUCKET così gli APK ufficiali non condividono lo spazio coi blob utente.
  ANDROID_RELEASES_BUCKET?: R2Bucket
  // NB: NON esiste un segreto del webhook Lightning, ed è deliberato. Il webhook
  // porta solo un payment hash; l'autenticità la stabilisce settle.ts
  // ri-chiedendo a phoenixd se quella invoice è pagata, per quanto e con quale
  // externalId (server-minted). Un segreto condiviso qui aggiungerebbe zero
  // sicurezza e toglierebbe attenzione all'invariante che la regge davvero.
  // Segreto Bearer per /api/nip05/cron (manutenzione scadenze). Pages secret.
  CRON_SECRET?: string
  // Freni anti-abuso condivisi (lib/ratelimit.ts). Tutti opzionali: i default
  // stanno nel codice, questi servono a stringere senza un redeploy.
  NIP05_RESERVE_MAX?: string          // prenotazioni per pubkey nella finestra (10)
  NIP05_RESERVE_IP_MAX?: string       // prenotazioni per IP nella finestra (30)
  NIP05_RESERVE_WINDOW_SEC?: string   // ampiezza della finestra (3600)
  NIP05_PENDING_MAX?: string          // nomi `pending` contemporanei per pubkey (3)
  LNURL_CALLBACK_MAX?: string         // invoice di donazione per IP nella finestra (20)
  LNURL_CALLBACK_WINDOW_SEC?: string  // ampiezza della finestra (3600)
  LNURL_SETTLED_MAX?: string          // chiamate a /api/lnurlp/settled per IP all'ora (120)
  ACCOUNT_EXPORT_MAX?: string         // export account per pubkey nella finestra (10)
  ACCOUNT_EXPORT_WINDOW_SEC?: string  // ampiezza della finestra (3600)
  // Pubkey admin (hex lowercase, separate da virgola) che possono revocare
  // qualsiasi nome via /api/nip05/revoke. Vuoto => solo il titolare revoca.
  ADMIN_PUBKEYS?: string
  // Lightning (phoenixd via Cloudflare Tunnel). Se assenti, reserve/renew
  // ripiegano sullo stub (utile finché il tunnel non è attivo).
  PHOENIXD_URL?: string        // es. https://ln.flectos.com
  PHOENIXD_PASSWORD?: string   // http-password-limited-access (NON la full)
  // IP del nodo phoenixd (FL-08). Opzionale e di sola esenzione: se impostato e
  // CF-Connecting-IP combacia, i webhook ln-webhook di quel mittente non passano
  // dal rate limit, perche' il nodo e' l'unica sorgente legittima di quei POST.
  // Configurarlo in produzione e' la scelta consigliata (vedi wrangler.example.toml).
  PHOENIXD_WEBHOOK_IP?: string
  // nsec dell'account di servizio Flectos per i reminder NIP-17 (hex o nsec1...).
  // Se assente, i reminder si saltano. MAI nel codice/repo: solo Secret Pages.
  // È anche la chiave che firma le zap receipt (kind:9735) delle donazioni e la
  // cui pubkey viene esposta come `nostrPubkey` nell'endpoint LNURL.
  FLECTOS_SERVICE_NSEC?: string
  // Local-part dell'indirizzo Lightning per le donazioni (default: "donazioni").
  // L'indirizzo completo è <DONATION_LN_NAME>@<host>.
  DONATION_LN_NAME?: string
  // Chiavi VAPID per il Web Push gateway (Fase 3). PUBLIC è esposta al client
  // (applicationServerKey), PRIVATE è un secret (firma il JWT VAPID). SUBJECT è
  // il contatto RFC 8292 ("mailto:..." o URL). Se assenti, il push è disattivato.
  VAPID_PUBLIC?: string
  VAPID_PRIVATE?: string
  VAPID_SUBJECT?: string
  // Soglie anti-abuso Blossom (#21, opzionali → default in lib/blossom/limits.ts,
  // così si tunano da dashboard Pages senza redeploy).
  BLOSSOM_FREE_CAP_BYTES?: string   // cap globale byte del free tier (default 50 GB)
  BLOSSOM_RATE_MAX?: string         // upload PICCOLI max per pubkey nella finestra (default 300)
  BLOSSOM_LARGE_RATE_MAX?: string   // upload GRANDI max per pubkey nella finestra (default 2000)
  BLOSSOM_RATE_WINDOW_SEC?: string  // finestra rate-limit in secondi (default 3600)
  // Secret condiviso col Worker inbox per /api/push/notify (#22, push event-driven).
  // Se assente, l'endpoint notify risponde 503 (il push resta via cron-poll).
  PUSH_NOTIFY_SECRET?: string
  // JSON del service account Firebase (segreto) per svegliare l'app Android
  // versione Play via FCM. Se assente, i dispositivi FCM non ricevono sveglie e
  // la registrazione FCM risponde 503: l'app ripiega su UnifiedPush o diretta.
  FCM_SERVICE_ACCOUNT?: string
  // Cutover fatture: "1" blocca reserve/renew prima di creare nuove invoice.
  // Il settlement di quelle già emesse (webhook/cron) continua.
  INVOICE_CREATION_PAUSED?: string
}

export type NameStatus = 'pending' | 'active' | 'grace' | 'revoked'
export type Tier = '1y' | '5y' | 'lifetime'

export interface NameRow {
  name: string
  pubkey_hex: string
  status: NameStatus
  tier: Tier | null
  created_at: number
  updated_at: number
  reserved_until: number | null
  expires_at: number | null
  grace_until: number | null
  invoice_id: string | null
  relays_json: string | null
  revoked_reason: string | null
  reminded_stage: number | null
}

/** unix seconds adesso. */
export function nowSec(): number {
  return Math.floor(Date.now() / 1000)
}

/** Legge una entry per nome (qualsiasi stato), o null. */
export async function getName(db: D1Database, name: string): Promise<NameRow | null> {
  return db.prepare('SELECT * FROM names WHERE name = ?').bind(name).first<NameRow>()
}

/** Legge la entry ATTIVA per nome (quella servita dal nostr.json), o null. */
export async function getActiveName(db: D1Database, name: string): Promise<NameRow | null> {
  return db
    .prepare("SELECT * FROM names WHERE name = ? AND status = 'active'")
    .bind(name)
    .first<NameRow>()
}

/**
 * Elenca i nomi posseduti da una pubkey (qualsiasi stato), per la UI "gestisci i
 * miei nomi". L'ordine mette prima gli attivi/in-grace, poi i pending, poi i
 * revocati; a parità, i più recenti prima. La pubkey deve venire dalla FIRMA
 * NIP-98 del chiamante (mai da un query param) per non esporre i nomi altrui.
 */
export async function getNamesByPubkey(db: D1Database, pubkey: string): Promise<NameRow[]> {
  const res = await db
    .prepare(
      `SELECT * FROM names WHERE pubkey_hex = ?
       ORDER BY
         CASE status WHEN 'active' THEN 0 WHEN 'grace' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,
         updated_at DESC`,
    )
    .bind(pubkey)
    .all<NameRow>()
  return res.results ?? []
}

/**
 * Registra l'uso di un evento di auth NIP-98 (anti-replay). Ritorna true se
 * l'inserimento è andato a buon fine (prima volta), false se l'id era già
 * presente (replay → la firma è già stata consumata).
 */
export async function consumeAuthEvent(db: D1Database, eventId: string, at: number): Promise<boolean> {
  try {
    const res = await db
      .prepare('INSERT INTO used_auth_events (event_id, used_at) VALUES (?, ?)')
      .bind(eventId, at)
      .run()
    return res.success
  } catch {
    // Violazione di PRIMARY KEY → replay.
    return false
  }
}
