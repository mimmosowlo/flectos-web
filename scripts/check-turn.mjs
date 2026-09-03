// Diagnostica del TURN Cloudflare: la key funziona, e il relay accetta davvero
// le credenziali che genera?
//
// Due controlli distinti, perché falliscono per motivi diversi:
//
//   1. CREDENZIALI — chiede a Cloudflare di generare credenziali effimere con la
//      nostra TURN key. Se fallisce qui, il problema è la key o il token.
//   2. ALLOCAZIONE — apre una vera allocazione TURN sulla 3478/udp con quelle
//      credenziali (RFC 5766: Allocate → 401 con realm/nonce → Allocate firmato
//      con MESSAGE-INTEGRITY). Se il primo passa e questo no, le credenziali
//      sono valide ma il traffico UDP non esce da questa rete — che è
//      esattamente il guasto che altrimenti si scopre come "le chiamate non si
//      agganciano e non si sa perché".
//
// Non tocca il repo e non stampa mai il token.
//
// Uso:
//   TURN_KEY_ID=xxx TURN_KEY_API_TOKEN=yyy node scripts/check-turn.mjs

import dgram from 'node:dgram'
import { createHash, createHmac, randomBytes } from 'node:crypto'

const KEY_ID = process.env.TURN_KEY_ID
const TOKEN = process.env.TURN_KEY_API_TOKEN

if (!KEY_ID || !TOKEN) {
  console.error('Servono TURN_KEY_ID e TURN_KEY_API_TOKEN nell\'ambiente.')
  console.error('Esempio: TURN_KEY_ID=... TURN_KEY_API_TOKEN=... node scripts/check-turn.mjs')
  process.exit(2)
}

const MAGIC = 0x2112a442
const ALLOCATE = 0x0003
const ALLOC_SUCCESS = 0x0103
const ALLOC_ERROR = 0x0113

const ATTR = {
  USERNAME: 0x0006,
  MESSAGE_INTEGRITY: 0x0008,
  ERROR_CODE: 0x0009,
  REALM: 0x0014,
  NONCE: 0x0015,
  XOR_RELAYED_ADDRESS: 0x0016,
  REQUESTED_TRANSPORT: 0x0019,
}

const pad4 = (n) => (n % 4 === 0 ? 0 : 4 - (n % 4))

function attr(type, value) {
  const head = Buffer.alloc(4)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(value.length, 2)
  return Buffer.concat([head, value, Buffer.alloc(pad4(value.length))])
}

function message(type, txId, attrs) {
  const body = Buffer.concat(attrs)
  const head = Buffer.alloc(20)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(body.length, 2)
  head.writeUInt32BE(MAGIC, 4)
  txId.copy(head, 8)
  return Buffer.concat([head, body])
}

/**
 * Aggiunge MESSAGE-INTEGRITY. L'HMAC si calcola sul messaggio con il campo
 * `length` dell'header GIÀ comprensivo dei 24 byte dell'attributo che stiamo per
 * aggiungere: è il dettaglio che fa fallire in silenzio le implementazioni
 * scritte a mano (RFC 5389 §15.4).
 */
function withIntegrity(msg, key) {
  const conLunghezza = Buffer.from(msg)
  conLunghezza.writeUInt16BE(msg.length - 20 + 24, 2)
  const mac = createHmac('sha1', key).update(conLunghezza).digest()
  return Buffer.concat([conLunghezza, attr(ATTR.MESSAGE_INTEGRITY, mac)])
}

function parseAttrs(buf) {
  const out = {}
  let i = 20
  while (i + 4 <= buf.length) {
    const type = buf.readUInt16BE(i)
    const len = buf.readUInt16BE(i + 2)
    out[type] = buf.subarray(i + 4, i + 4 + len)
    i += 4 + len + pad4(len)
  }
  return out
}

function xorAddress(value) {
  // XOR-RELAYED-ADDRESS: famiglia(1B dopo 1B riservato), porta e indirizzo in XOR
  // col magic cookie. Solo IPv4, basta per la diagnostica.
  const family = value.readUInt8(1)
  const port = value.readUInt16BE(2) ^ (MAGIC >>> 16)
  if (family !== 0x01) return `famiglia ${family} (non IPv4)`
  const ip = []
  for (let i = 0; i < 4; i++) ip.push(value.readUInt8(4 + i) ^ ((MAGIC >>> (24 - 8 * i)) & 0xff))
  return `${ip.join('.')}:${port}`
}

function send(sock, host, port, buf, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      sock.removeListener('message', onMsg)
      reject(new Error('nessuna risposta entro il timeout'))
    }, timeoutMs)
    const onMsg = (data) => {
      clearTimeout(t)
      sock.removeListener('message', onMsg)
      resolve(data)
    }
    sock.on('message', onMsg)
    sock.send(buf, port, host, (err) => {
      if (err) {
        clearTimeout(t)
        sock.removeListener('message', onMsg)
        reject(err)
      }
    })
  })
}

// ── 1. Credenziali ───────────────────────────────────────────────────────────

console.log('')
console.log(`TURN key ${KEY_ID.slice(0, 8)}…`)
console.log('')
process.stdout.write('1. Generazione credenziali… ')

let iceServers
try {
  const res = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${KEY_ID}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 600 }),
    },
  )
  if (!res.ok) {
    console.log('FALLITA')
    console.log(`   HTTP ${res.status}. ${res.status === 401 || res.status === 403
      ? 'Token non valido per questa key, o key inesistente.'
      : 'Risposta inattesa da Cloudflare.'}`)
    console.log(`   ${(await res.text()).slice(0, 300)}`)
    process.exit(1)
  }
  const data = await res.json()
  iceServers = data.iceServers
  if (!Array.isArray(iceServers) || iceServers.length === 0) {
    console.log('FALLITA')
    console.log('   Risposta senza iceServers.')
    process.exit(1)
  }
} catch (e) {
  console.log('FALLITA')
  console.log(`   ${String(e.message ?? e)}`)
  process.exit(1)
}

console.log('ok')

const relay = iceServers.find((s) => {
  const urls = Array.isArray(s.urls) ? s.urls : [s.urls]
  return urls.some((u) => /^turns?:/.test(u)) && s.username && s.credential
})

for (const s of iceServers) {
  const urls = Array.isArray(s.urls) ? s.urls : [s.urls]
  console.log(`   ${urls.join('\n   ')}`)
}

if (!relay) {
  console.log('')
  console.log('   Nessun server TURN con credenziali nella risposta: la key esiste ma non')
  console.log('   abilita il relay. Verifica il tipo di key sul dashboard.')
  process.exit(1)
}

// ── 2. Allocazione reale ─────────────────────────────────────────────────────

const urls = Array.isArray(relay.urls) ? relay.urls : [relay.urls]
const udp = urls.find((u) => /^turn:/.test(u) && /transport=udp/.test(u)) ?? urls.find((u) => /^turn:/.test(u))
const m = /^turns?:([^:?]+):(\d+)/.exec(udp ?? '')
if (!m) {
  console.log('')
  console.log('   URL TURN non interpretabile, salto la prova di allocazione.')
  process.exit(0)
}
const [, host, portStr] = m
const port = Number(portStr)

console.log('')
process.stdout.write(`2. Allocazione su ${host}:${port}/udp… `)

const sock = dgram.createSocket('udp4')
try {
  const txId = randomBytes(12)
  const reqTransport = attr(ATTR.REQUESTED_TRANSPORT, Buffer.from([17, 0, 0, 0])) // 17 = UDP

  // Primo Allocate senza credenziali: il server risponde 401 con realm e nonce.
  const primo = await send(sock, host, port, message(ALLOCATE, txId, [reqTransport]))
  const a1 = parseAttrs(primo)
  const realm = a1[ATTR.REALM]
  const nonce = a1[ATTR.NONCE]
  if (primo.readUInt16BE(0) !== ALLOC_ERROR || !realm || !nonce) {
    console.log('INATTESA')
    console.log(`   Il server non ha chiesto autenticazione (tipo 0x${primo.readUInt16BE(0).toString(16)}).`)
    process.exit(1)
  }

  // Chiave long-term: MD5(username:realm:password).
  const key = createHash('md5')
    .update(`${relay.username}:${realm.toString()}:${relay.credential}`)
    .digest()

  const txId2 = randomBytes(12)
  const firmato = withIntegrity(
    message(ALLOCATE, txId2, [
      reqTransport,
      attr(ATTR.USERNAME, Buffer.from(relay.username)),
      attr(ATTR.REALM, realm),
      attr(ATTR.NONCE, nonce),
    ]),
    key,
  )

  const secondo = await send(sock, host, port, firmato)
  const tipo = secondo.readUInt16BE(0)
  const a2 = parseAttrs(secondo)

  if (tipo === ALLOC_SUCCESS) {
    const rel = a2[ATTR.XOR_RELAYED_ADDRESS]
    console.log('ok')
    if (rel) console.log(`   Indirizzo di relay assegnato: ${xorAddress(rel)}`)
    console.log('')
    console.log('Il TURN funziona: credenziali valide e allocazione riuscita.')
  } else {
    const err = a2[ATTR.ERROR_CODE]
    const code = err ? err.readUInt8(2) * 100 + err.readUInt8(3) : '?'
    const reason = err ? err.subarray(4).toString() : ''
    console.log('RIFIUTATA')
    console.log(`   Errore ${code} ${reason}`)
    console.log('   Credenziali generate ma non accettate: se il codice è 401, la key')
    console.log('   potrebbe essere stata rigenerata dopo il fetch.')
    process.exit(1)
  }
} catch (e) {
  console.log('FALLITA')
  console.log(`   ${String(e.message ?? e)}`)
  console.log('')
  console.log('   Le credenziali sono valide (passo 1 ok) ma il pacchetto UDP non ha')
  console.log('   avuto risposta. Quasi sempre è la rete locale che blocca l\'UDP in')
  console.log('   uscita, non Cloudflare. In quel caso i client useranno comunque')
  console.log('   turns: su 443/tcp, che passa quasi ovunque.')
  process.exit(1)
} finally {
  sock.close()
}

console.log('')
