// F-31: il tetto di scrittura dell'inbox non deve moltiplicarsi col numero di
// connessioni.
//
// Riproduce l'attacco vero: gift wrap firmati con chiavi EFFIMERE (come vuole
// NIP-59) e indirizzati al titolare. Nessuna AUTH serve per depositare, è il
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

// ── Eventi del TITOLARE da una connessione non autenticata ────────────────
// Firmati sono pubblici: chiunque può rigiocarli. Con SEC-21 gli eventi con
// `pubkey === owner` senza AUTH NIP-42 vengono rifiutati subito con
// `auth-required:`, prima ancora del tetto per-inbox; lo stesso tipo di evento
// dal titolare autenticato continua invece a passare senza toccare il tetto.
const skTitolare = hexToBytes('1'.repeat(64))
const anonima = await apri()
await attesa(300)
const rigiocato = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'nota pubblica' }, skTitolare)
anonima.invia(['EVENT', rigiocato])
await attesa(1000)
const esitoAnonimo = anonima.msgs.find((m) => m[0] === 'OK' && m[1] === rigiocato.id)
const okAnonimo = esitoAnonimo?.[2] === false && String(esitoAnonimo[3]).startsWith('auth-required:')
console.log(okAnonimo
  ? '  OK   un evento del titolare senza AUTH viene rifiutato con auth-required'
  : `  FAIL evento del titolare senza AUTH non rifiutato con auth-required: ${JSON.stringify(esitoAnonimo)}`)

const sfida = anonima.msgs.find((m) => m[0] === 'AUTH')?.[1]
anonima.invia(['AUTH', finalizeEvent({
  kind: 22242, created_at: Math.floor(Date.now() / 1000),
  tags: [['relay', `http://127.0.0.1:${PORTA}/${titolare}`], ['challenge', sfida]], content: '',
}, skTitolare)])
await attesa(500)
const proprio = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'dal titolare' }, skTitolare)
anonima.invia(['EVENT', proprio])
await attesa(1000)
const esitoProprio = anonima.msgs.find((m) => m[0] === 'OK' && m[1] === proprio.id)
const okProprio = esitoProprio?.[2] === true
console.log(okProprio
  ? '  OK   il titolare autenticato non è toccato dal tetto'
  : `  FAIL il titolare autenticato è stato fermato: ${JSON.stringify(esitoProprio)}`)
anonima.ws.close()
process.exit(ok && okAnonimo && okProprio ? 0 : 1)
