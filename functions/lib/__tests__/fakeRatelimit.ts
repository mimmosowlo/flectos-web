// Il comportamento di `rate_limit_log` come lo esegue SQLite, in un posto solo.
//
// Perché un modulo condiviso e non tre copie. Le tre copie esistevano, e quando
// FL-16 ha cambiato la forma della query — da `SELECT COUNT` + `INSERT` separati a
// una sola istruzione atomica — **cinque test di altri finding sono diventati
// rossi**: i finti D1 riconoscevano `INSERT INTO rate_limit_log` per prefisso e
// inserivano senza guardia, quindi il limiter sembrava sempre consentire. Il
// codice era giusto, i finti erano fermi alla forma vecchia.
//
// Qui le tre operazioni sono implementate una volta, con la semantica vera
// (`meta.changes` = 1 solo se la riga è entrata), e i finti che usano il modulo
// non devono sapere com'è scritta la query. Il prossimo cambio di forma tocca
// questo file e basta.
//
// NON è un file di test (`*.test.ts`): Vitest non lo raccoglie, e nessuno lo
// esegue da solo.
export interface RigaRateLimit {
  bucket: string
  subject: string
  ts: number
}

export interface EsitoSql {
  success: boolean
  meta: { changes: number }
}

/**
 * Le operazioni su `rate_limit_log`, con la stessa semantica di SQLite.
 *
 * `first`/`run` ritornano `undefined` quando la query NON è su questa tabella:
 * chi li usa continua con le proprie, così un finto D1 composto (entitlement,
 * invoice, auth events) può delegare solo questa parte.
 */
export function rateLimitFinto(rateLog: RigaRateLimit[]) {
  const conta = (bucket: string, subject: string, since: number): number =>
    rateLog.filter((r) => r.bucket === bucket && r.subject === subject && r.ts >= since).length

  return {
    rateLog,
    first(n: string, args: unknown[]): { n: number } | undefined {
      if (n.startsWith('SELECT COUNT(*) AS n FROM rate_limit_log')) {
        const [bucket, subject, since] = args as [string, string, number]
        return { n: conta(bucket, subject, since) }
      }
      return undefined
    },
    run(n: string, args: unknown[]): EsitoSql | undefined {
      if (n.startsWith('DELETE FROM rate_limit_log')) {
        const [bucket, subject, since] = args as [string, string, number]
        const prima = rateLog.length
        for (let i = rateLog.length - 1; i >= 0; i--) {
          if (rateLog[i].bucket === bucket && rateLog[i].subject === subject && rateLog[i].ts < since) {
            rateLog.splice(i, 1)
          }
        }
        return { success: true, meta: { changes: prima - rateLog.length } }
      }
      // Forma ATOMICA (FL-16): conteggio e inserimento nella stessa istruzione.
      // Il `SELECT` non ha una `FROM` propria: è la forma `INSERT ... SELECT ... WHERE`.
      if (/^INSERT INTO rate_limit_log[\s\S]*SELECT[\s\S]*COUNT\(\*\)/i.test(n)) {
        const [bucket, subject, ts, , , since, max] = args as [
          string, string, number, string, string, number, number,
        ]
        if (conta(bucket, subject, since) >= max) return { success: true, meta: { changes: 0 } }
        rateLog.push({ bucket, subject, ts })
        return { success: true, meta: { changes: 1 } }
      }
      // Forma VULNERABILE, tenuta perché un test che la reintroducesse non resti
      // verde per distrazione: inserimento nudo, senza guardia.
      if (n.startsWith('INSERT INTO rate_limit_log')) {
        const [bucket, subject, ts] = args as [string, string, number]
        rateLog.push({ bucket, subject, ts })
        return { success: true, meta: { changes: 1 } }
      }
      return undefined
    },
  }
}
