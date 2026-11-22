// Rate-limit a finestra scorrevole, condiviso fra endpoint.
//
// Stessa meccanica di `checkAndRecordUploadRate` (blossom/limits.ts), ma con un
// soggetto opaco e un bucket per endpoint: così un limite non consuma il budget
// di un altro e lo stesso helper copre pubkey, IP e nomi.
//
// Cosa NON è: un anti-Sybil. Le chiavi Nostr sono gratis e gli IP si cambiano.
// Serve a rendere costoso il logorio di una risorsa a consumo (l'API TURN di
// Cloudflare, phoenixd, il registro dei nomi), non a identificare qualcuno.

import type { Env } from './db'

export interface RateLimit {
  /** Nome del bucket: separa gli endpoint fra loro. */
  bucket: string
  /** Chi limitiamo: pubkey hex, IP, nome… Opaco. */
  subject: string
  /** Massimo di eventi consentiti nella finestra. */
  max: number
  /** Ampiezza della finestra in secondi. */
  windowSec: number
}

/**
 * Registra un evento del soggetto nella finestra SE è sotto il limite, e dice se
 * l'ha fatto. Pota le righe scadute dello stesso soggetto, così la tabella non
 * cresce senza fine.
 *
 * La decisione e la registrazione sono UNA istruzione (FL-16): vedi il commento
 * nel corpo per il perché — in breve, con due istruzioni separate il tetto si
 * aggira con la concorrenza.
 *
 * Fail-OPEN se il DB non è raggiungibile: questo è un freno anti-abuso, non un
 * controllo di autorizzazione. Far cadere le chiamate di tutti perché D1 ha un
 * singhiozzo sarebbe un danno maggiore dell'abuso che previene, e chi *deve*
 * essere fermato (auth, entitlement, quota) è fermato altrove, fail-closed.
 */
export async function checkAndRecordRate(db: D1Database, limit: RateLimit, now: number): Promise<boolean> {
  const since = now - limit.windowSec
  try {
    await db
      .prepare('DELETE FROM rate_limit_log WHERE bucket = ? AND subject = ? AND ts < ?')
      .bind(limit.bucket, limit.subject, since)
      .run()

    // LA DECISIONE È UNA SOLA ISTRUZIONE (FL-16). Prima erano tre: `DELETE`,
    // `SELECT COUNT(*)` e `INSERT`, con il conteggio letto in una e la scrittura
    // in un'altra. Fra le due c'è una finestra in cui N richieste concorrenti
    // leggono lo stesso conteggio — tutte sotto il limite — e inseriscono tutte:
    // il tetto si aggira con la concorrenza, che è esattamente il modo in cui
    // arriva un attacco a un endpoint a consumo.
    //
    // Qui il conteggio e l'inserimento stanno nella stessa frase, quindi SQLite
    // (che serializza gli scrittori) non può interporre niente: o la riga entra
    // — e `changes` vale 1, quindi si consente — o il `WHERE` è falso e non entra
    // niente. Il parametro `bucket`/`subject` compare due volte perché si usano i
    // segnaposto posizionali semplici: i numerati (`?1`) dipenderebbero dal
    // dialetto, e qui la query deve restare leggibile da chi la legge in D1.
    const esito = await db
      .prepare(
        `INSERT INTO rate_limit_log (bucket, subject, ts)
         SELECT ?, ?, ?
         WHERE (SELECT COUNT(*) FROM rate_limit_log WHERE bucket = ? AND subject = ? AND ts >= ?) < ?`,
      )
      .bind(limit.bucket, limit.subject, now, limit.bucket, limit.subject, since, limit.max)
      .run()
    return (esito.meta?.changes ?? 0) > 0
  } catch {
    return true
  }
}

/**
 * IP del chiamante secondo Cloudflare. `CF-Connecting-IP` è messo dall'edge e
 * non è sovrascrivibile dal client; `X-Forwarded-For` NON viene letto proprio
 * perché lo è. Senza header il soggetto diventa una costante: tutti gli anonimi
 * condividono un solo budget, che è il comportamento prudente.
 */
export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || 'ip-sconosciuto'
}

/** Numero positivo da env, con default. Stessa forma di blossom/limits.ts. */
export function posInt(v: string | undefined, def: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : def
}

export type { Env }
