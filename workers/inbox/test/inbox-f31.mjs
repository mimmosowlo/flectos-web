// F-31: il tetto di scrittura dell'inbox non deve moltiplicarsi col numero di
// connessioni.
//
// Riproduce l'attacco vero: gift wrap firmati con chiavi EFFIMERE (come vuole
// NIP-59) e indirizzati al titolare. Nessuna AUTH serve per depositare — è il
// punto dell'inbox. Il rate-limit per-connessione e' 20 eventi in 10 s: con 8
// connessioni diventano 160, cioe' oltre il tetto per-inbox di 120/minuto.
//
// Se il tetto per-inbox non ci fosse, passerebbero tutti e 160: e' esattamente
// la moltiplicazione per K che l'audit descrive.
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools'
import { hexToBytes } from '@noble/hashes/utils.js'

const PORTA = process.argv[2] || '8787'
const titolare = getPublicKey(hexToBytes('1'.repeat(64)))
const CONNESSIONI = 8
const PER_CONNESSIONE = 20 // esattamente il limite per-connessione

function apri() {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORTA}/${titolare}`)
    const msgs = []
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data))
    ws.onopen = () => res({ ws, msgs, invia: (m) => ws.send(JSON.stringify(m)) })
  })
}
const attesa = (ms) => new Promise((r) => setTimeout(r, ms))

const conns = await Promise.all(Array.from({ length: CONNESSIONI }, apri))

let inviati = 0
for (let i = 0; i < PER_CONNESSIONE; i++) {
  for (const c of conns) {
    // Chiave effimera NUOVA per ogni wrap: e' cio' che rende impossibile una
    // quota per-mittente, e per cui serve un tetto per-inbox.
    const sk = generateSecretKey()
    c.invia(['EVENT', finalizeEvent({
      kind: 1059, created_at: Math.floor(Date.now() / 1000),
      tags: [['p', titolare]], content: 'riempimento-' + i,
    }, sk)])
    inviati++
  }
}
await attesa(4000)

const tutti = conns.flatMap((c) => c.msgs)
const accettati = tutti.filter((m) => m[0] === 'OK' && m[2] === true).length
const perInbox = tutti.filter((m) => m[0] === 'OK' && m[2] === false && String(m[3]).includes('inbox troppo sollecitata')).length
const perConn = tutti.filter((m) => m[0] === 'OK' && m[2] === false && String(m[3]).includes('troppi eventi')).length

console.log(`  inviati ${inviati} da ${CONNESSIONI} connessioni`)
console.log(`  accettati: ${accettati}`)
console.log(`  rifiutati dal tetto PER-INBOX: ${perInbox}`)
console.log(`  rifiutati dal limite per-connessione: ${perConn}`)

// Il tetto e' 120/minuto: gli accettati non devono superarlo, e qualcuno deve
// essere stato fermato proprio da quello.
const ok = perInbox > 0 && accettati <= 120
console.log(ok
  ? '  OK   il tetto per-inbox regge: K connessioni non lo moltiplicano'
  : '  FAIL le connessioni multiple hanno aggirato il tetto')
for (const c of conns) c.ws.close()
process.exit(ok ? 0 : 1)
