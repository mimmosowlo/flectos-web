// Diagnostica: i relay accettano e CONSEGNANO gli eventi ephemeral kind:21059?
//
// Perché serve: le chiamate NIP-AC trasportano il signaling (offer/answer/ICE)
// dentro gift wrap EPHEMERAL kind:21059. Gli eventi nel range 20000-29999 non
// vengono conservati dai relay: o arrivano a una subscription VIVA in quel
// momento, o sono persi. Alcuni relay li rifiutano del tutto per policy.
// Se la copertura è scarsa, l'inbox relay diventa il percorso primario delle
// chiamate e non un'ottimizzazione — cambia l'architettura, quindi va misurato
// PRIMA di scrivere il codice delle chiamate.
//
// Uso:
//   node scripts/check-ephemeral-relays.mjs
//   node scripts/check-ephemeral-relays.mjs wss://relay.uno wss://relay.due
//
// Cosa fa, per ogni relay:
//   1. apre DUE connessioni (publisher e subscriber separati: diversi relay non
//      ri-consegnano al mittente un evento sulla stessa connessione, e un test
//      a una connessione sola darebbe falsi negativi)
//   2. il subscriber apre una REQ su kinds:[21059] #p=<chiave usa e getta>
//   3. il publisher invia un 21059 di dimensione realistica (~4 KB, quanto un
//      offer SDP wrappato) e un 1059 di controllo
//   4. registra: OK/rifiuto, motivo, e se l'evento è ARRIVATO al subscriber
//
// Il controllo kind:1059 distingue "il relay non vuole gli ephemeral" da "il
// relay non vuole NOI" (pubkey sconosciuta, richiede AUTH, whitelist, a pagamento).
// Porta un tag NIP-40 ["expiration"] a +5 minuti così i relay conformi lo
// scartano da soli: il test non lascia rifiuti permanenti in giro.
//
// Nessun dato reale coinvolto: chiave effimera generata sul momento, contenuto
// casuale. Non serve login.

import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'

// Allineati a DEFAULT_RELAYS in src/store/relayStore.ts. Tenuti qui a mano
// perché questo è uno script node puro e relayStore.ts è un modulo TS con
// dipendenze da zustand: importarlo richiederebbe un transpile per un check
// diagnostico. Se cambiano i default, aggiorna anche questa lista.
const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://relay.0xchat.com',
]

const RELAYS = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_RELAYS

const TIMEOUT_MS = 12_000
const SUB_SETTLE_MS = 1_500 // attesa dopo la REQ prima di pubblicare
const PAYLOAD_BYTES = 4096  // ordine di grandezza di un offer SDP wrappato NIP-44

const now = () => Math.floor(Date.now() / 1000)

function randomPayload(bytes) {
  const buf = Buffer.alloc(bytes)
  // riempimento a blocchi: crypto.getRandomValues ha un cap di 65536 byte
  for (let off = 0; off < bytes; off += 65536) {
    crypto.getRandomValues(buf.subarray(off, Math.min(off + 65536, bytes)))
  }
  return buf.toString('base64')
}

const sk = generateSecretKey()
const pk = getPublicKey(sk)

function buildEvents() {
  const content = randomPayload(PAYLOAD_BYTES)
  const ephemeral = finalizeEvent(
    { kind: 21059, created_at: now(), tags: [['p', pk]], content },
    sk,
  )
  const durable = finalizeEvent(
    {
      kind: 1059,
      created_at: now(),
      // NIP-40: i relay conformi lo eliminano da soli dopo 5 minuti, così il
      // test non sporca i relay pubblici con un evento permanente.
      tags: [['p', pk], ['expiration', String(now() + 300)]],
      content,
    },
    sk,
  )
  return { ephemeral, durable }
}

function open(url) {
  return new Promise((resolve, reject) => {
    let ws
    try {
      ws = new WebSocket(url)
    } catch (e) {
      reject(e)
      return
    }
    const t = setTimeout(() => {
      try { ws.close() } catch { /* già chiuso */ }
      reject(new Error('timeout in connessione'))
    }, TIMEOUT_MS)
    ws.addEventListener('open', () => { clearTimeout(t); resolve(ws) }, { once: true })
    ws.addEventListener('error', () => {
      clearTimeout(t)
      reject(new Error('errore di connessione'))
    }, { once: true })
  })
}

async function probe(url) {
  const res = {
    url,
    connesso: false,
    ephAccettato: null,   // true | false | null (nessun OK ricevuto)
    ephMotivo: '',
    ephConsegnato: false,
    durAccettato: null,
    durMotivo: '',
    authRichiesta: false,
    errore: '',
  }

  const { ephemeral, durable } = buildEvents()
  let pub, sub

  try {
    ;[pub, sub] = await Promise.all([open(url), open(url)])
    res.connesso = true
  } catch (e) {
    res.errore = String(e.message ?? e)
    for (const s of [pub, sub]) { try { s?.close() } catch { /* noop */ } }
    return res
  }

  const subId = 'eph-' + Math.random().toString(36).slice(2, 10)

  const done = new Promise((resolve) => {
    const finish = () => resolve()
    const timer = setTimeout(finish, TIMEOUT_MS)

    let okCount = 0
    const maybeFinish = () => {
      // Chiude presto solo se abbiamo TUTTE le risposte utili: i due OK e la
      // consegna. Senza la consegna si aspetta il timeout — è proprio il caso
      // "accettato ma non ri-consegnato" che vogliamo distinguere.
      if (okCount >= 2 && res.ephConsegnato) { clearTimeout(timer); finish() }
    }

    sub.addEventListener('message', (ev) => {
      let msg
      try { msg = JSON.parse(ev.data) } catch { return }
      if (msg[0] === 'EVENT' && msg[1] === subId && msg[2]?.id === ephemeral.id) {
        res.ephConsegnato = true
        maybeFinish()
      } else if (msg[0] === 'AUTH') {
        res.authRichiesta = true
      } else if (msg[0] === 'CLOSED' && msg[1] === subId) {
        if (String(msg[2] ?? '').startsWith('auth-required')) res.authRichiesta = true
        res.errore ||= `REQ chiusa: ${msg[2] ?? ''}`
      }
    })

    pub.addEventListener('message', (ev) => {
      let msg
      try { msg = JSON.parse(ev.data) } catch { return }
      if (msg[0] === 'OK') {
        const [, id, ok, reason] = msg
        if (id === ephemeral.id) { res.ephAccettato = !!ok; res.ephMotivo = reason ?? ''; okCount++ }
        else if (id === durable.id) { res.durAccettato = !!ok; res.durMotivo = reason ?? ''; okCount++ }
        if (String(reason ?? '').startsWith('auth-required')) res.authRichiesta = true
        maybeFinish()
      } else if (msg[0] === 'AUTH') {
        res.authRichiesta = true
      }
    })

    sub.send(JSON.stringify(['REQ', subId, { kinds: [21059], '#p': [pk], since: now() - 5 }]))
    setTimeout(() => {
      // Pubblicati DOPO che la REQ si è assestata: un ephemeral pubblicato
      // prima che la subscription sia attiva è perso per definizione, e
      // sembrerebbe un rifiuto del relay.
      try {
        pub.send(JSON.stringify(['EVENT', ephemeral]))
        pub.send(JSON.stringify(['EVENT', durable]))
      } catch (e) {
        res.errore ||= String(e.message ?? e)
      }
    }, SUB_SETTLE_MS)
  })

  await done
  for (const s of [pub, sub]) { try { s.close() } catch { /* noop */ } }
  return res
}

function verdetto(r) {
  if (!r.connesso) return 'IRRAGGIUNGIBILE'
  if (r.ephConsegnato) return 'OK'
  if (r.ephAccettato === false) {
    return r.authRichiesta ? 'RIFIUTATO (AUTH)' : 'RIFIUTATO'
  }
  if (r.authRichiesta) return 'AUTH RICHIESTA'
  // Accettato (o silenzio) ma mai ri-consegnato alla subscription viva: per le
  // chiamate è indistinguibile da un rifiuto — il peer non squilla.
  return 'NON CONSEGNATO'
}

const risultati = await Promise.all(RELAYS.map(probe))

console.log('')
console.log(`Test ephemeral kind:21059 — payload ${PAYLOAD_BYTES} byte — pubkey usa e getta ${pk.slice(0, 8)}…`)
console.log('')

const col = (s, n) => String(s).padEnd(n)
console.log(col('RELAY', 28), col('21059 OK', 10), col('CONSEGNATO', 12), col('1059 OK', 9), 'VERDETTO')
console.log('-'.repeat(84))
for (const r of risultati) {
  const eph = r.ephAccettato === null ? '—' : r.ephAccettato ? 'sì' : 'no'
  const dur = r.durAccettato === null ? '—' : r.durAccettato ? 'sì' : 'no'
  console.log(
    col(r.url.replace('wss://', ''), 28),
    col(eph, 10),
    col(r.ephConsegnato ? 'sì' : 'no', 12),
    col(dur, 9),
    verdetto(r),
  )
}

const conMotivo = risultati.filter((r) => r.ephMotivo || r.durMotivo || r.errore)
if (conMotivo.length) {
  console.log('')
  console.log('Motivi riportati dai relay:')
  for (const r of conMotivo) {
    if (r.ephMotivo) console.log(`  ${r.url} — 21059: ${r.ephMotivo}`)
    if (r.durMotivo) console.log(`  ${r.url} — 1059:  ${r.durMotivo}`)
    if (r.errore) console.log(`  ${r.url} — ${r.errore}`)
  }
}

const usabili = risultati.filter((r) => verdetto(r) === 'OK')
console.log('')
console.log(`Relay utilizzabili per il signaling delle chiamate: ${usabili.length}/${risultati.length}`)
if (usabili.length === 0) {
  console.log('→ Nessun relay pubblico consegna i 21059: le chiamate DEVONO passare dall\'inbox relay.')
} else if (usabili.length < risultati.length) {
  console.log('→ Copertura parziale: pubblicare il signaling su tutti i relay noti e non fare')
  console.log('  affidamento su un relay singolo. Un solo relay usabile in comune tra i due peer')
  console.log('  è sufficiente perché la chiamata parta.')
}

// '—' nella colonna "21059 OK" non è un guasto: la NIP-01 non obbliga il relay a
// mandare OK per gli ephemeral. Quello che conta è la colonna CONSEGNATO.
console.log('')
process.exit(0)
