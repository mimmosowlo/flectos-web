// Le chiavi del servizio devono restare SEPARATE.
//
// Fino al 2026-09-11 una sola chiave era tre cose insieme: l'identità Nostr del
// dominio (`_@flectos.com`), il mittente dei promemoria di scadenza, e
// l'amministratore che può revocare il nome di chiunque. La sua nsec viveva
// come secret su Cloudflare, perché serviva a firmare quei promemoria — quindi
// un solo secret compromesso valeva tutti e tre i poteri: parlare come
// flectos.com, mandare DM che l'app mostra come provenienti da Flectos, e
// revocare i nomi dei clienti.
//
// Separarle è costato poco. Rimetterle insieme costerebbe altrettanto poco, ed è
// il genere di cosa che succede per distrazione: il commento nel codice diceva
// letteralmente «TENERE IN SYNC». Questo test è quello che si oppone.
//
// Legge i sorgenti come testo invece di importare le costanti: due delle tre non
// sono esportate, e non vale la pena esportarle solo per essere testate. È lo
// stesso schema di functions/__tests__/routes.test.ts.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { nip19 } from 'nostr-tools'

/** Prima npub che compare nel file. */
function npubIn(percorso: string): string {
  const m = readFileSync(percorso, 'utf8').match(/npub1[0-9a-z]{58}/)
  if (!m) throw new Error(`nessuna npub trovata in ${percorso}`)
  return m[0]
}

const ADMIN = npubIn('src/components/auth/IdentityPanel.tsx')
const MITTENTE_PROMEMORIA = npubIn('src/components/nip05/Nip05Page.tsx')
const DONAZIONI = npubIn('src/lib/config/donation.ts')

/** hex della pubkey che la migration del root assegna a `_`, letta come testo. */
const ROOT_HEX = (() => {
  const m = readFileSync('migrations/0014_root_identity_offline.sql', 'utf8')
    .match(/pubkey_hex = '([0-9a-f]{64})'/)
  if (!m) throw new Error('nessun pubkey_hex in 0014_root_identity_offline.sql')
  return m[1]
})()

describe('separazione delle chiavi di servizio', () => {
  it('la chiave admin NON è quella che manda i promemoria', () => {
    // È la separazione che conta di più: il mittente dei promemoria firma sul
    // server, quindi la sua nsec è per forza online. Il potere di revocare i
    // nomi dei clienti non deve stare su una chiave online.
    expect(ADMIN).not.toBe(MITTENTE_PROMEMORIA)
  })

  it('la chiave admin NON è quella delle donazioni', () => {
    expect(ADMIN).not.toBe(DONAZIONI)
  })

  it('mittente promemoria e donazioni sono invece la STESSA chiave', () => {
    // Questo accoppiamento è voluto: sono due facce dello stesso ruolo, «il
    // servizio Flectos che parla agli utenti». Se un giorno si separassero
    // anche loro, questo test va aggiornato di proposito — non aggirato.
    expect(MITTENTE_PROMEMORIA).toBe(DONAZIONI)
  })

  it('la vecchia chiave unica non torna ad essere admin', () => {
    // 2aa4c1f6… era tutto insieme. Resta legittima come mittente dei promemoria
    // (era già online e lo resta), ma non deve tornare ad essere l'admin.
    const VECCHIA_UNICA = 'npub192jvran3a7vvsvmzlschugz75hrnup6hhxg503llwaathnaw3w4qrmz4st'
    expect(ADMIN).not.toBe(VECCHIA_UNICA)
  })

  it('il root `_@flectos.com` non è la chiave che firma sul server', () => {
    // Completa la separazione: `_` deve puntare alla chiave A, generata
    // offline e mai transitata su un server. Se tornasse ad essere il
    // mittente dei promemoria (che per forza vive online come
    // FLECTOS_SERVICE_NSEC), un solo secret compromesso varrebbe di
    // nuovo l'identità del dominio.
    expect(ROOT_HEX).not.toBe(nip19.decode(MITTENTE_PROMEMORIA).data)
    expect(ROOT_HEX).not.toBe(nip19.decode(ADMIN).data)
  })
})
