// W-SEC-1 (audit 2026-12-05): riempire l'inbox di finte chiamate non deve
// bloccare i messaggi del titolare, e una vecchia versione di un evento
// replaceable non deve affiancarsi a quella nuova.
//
// Riproduce l'attacco vero: signaling di chiamata (kind 21059) firmato con
// chiavi effimere, da più connessioni, ognuna sotto il proprio limite di 90
// eventi in 10 secondi, ogni evento vicino al tetto di 128 KB. Prima del fix
// passavano tutti, gonfiavano il database oltre la quota e da lì i gift wrap
// venivano rifiutati con `full` fino allo sweep successivo, sei ore dopo.
//
// Va eseguito PRIMA di test:f31: f31 consuma il tetto di scrittura dei gift
// wrap, e qui serve un gift wrap accettato alla fine.
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools'
import { hexToBytes } from '@noble/hashes/utils.js'

const PORTA = process.argv[2] || '8787'
const sk = hexToBytes('1'.repeat(64))
const titolare = getPublicKey(sk)
const base = `ws://127.0.0.1:${PORTA}/${titolare}`

let falliti = 0
const ok = (n, c, extra = '') => { if (!c) falliti++; console.log(`  ${c ? 'OK  ' : 'FAIL'} ${n}${extra ? ', ' + extra : ''}`) }
const attesa = (ms) => new Promise((r) => setTimeout(r, ms))

function connetti() {
  return new Promise((res, rej) => {
    const ws = new WebSocket(base)
    const msgs = []
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data))
    ws.onerror = () => rej(new Error('errore socket'))
    ws.onopen = () => res({ ws, msgs, invia: (m) => ws.send(JSON.stringify(m)) })
  })
}

// ── 1. Inondazione di finte chiamate ──────────────────────────────────────
const CONNESSIONI = 6
const PER_CONNESSIONE = 60 // sotto il limite per-connessione di 90/10 s
const PADDING = 'x'.repeat(100 * 1024)

const conns = await Promise.all(Array.from({ length: CONNESSIONI }, connetti))
for (let i = 0; i < PER_CONNESSIONE; i++) {
  for (const c of conns) {
    c.invia(['EVENT', finalizeEvent({
      kind: 21059, created_at: Math.floor(Date.now() / 1000),
      tags: [['p', titolare]], content: PADDING + i,
    }, generateSecretKey())])
  }
}
await attesa(8000)
const risposte = conns.flatMap((c) => c.msgs).filter((m) => m[0] === 'OK')
const accettati = risposte.filter((m) => m[2] === true).length
const fermati = risposte.filter((m) => m[2] === false && String(m[3]).includes('signaling di chiamata')).length
console.log(`  finte chiamate: ${CONNESSIONI * PER_CONNESSIONE} inviate (~${(CONNESSIONI * PER_CONNESSIONE * 100 / 1024).toFixed(0)} MB), ${accettati} accettate, ${fermati} fermate dal tetto`)
ok('il tetto per-inbox del signaling scatta', fermati > 0)
ok('le chiamate accettate stanno nel tetto di 4 MB', accettati * 100 <= 4 * 1024 + 200, `${accettati} da ~100 KB`)
for (const c of conns) c.ws.close()

// ── 2. I messaggi veri passano ancora ─────────────────────────────────────
const m = await connetti()
const wrap = finalizeEvent({
  kind: 1059, created_at: Math.floor(Date.now() / 1000),
  tags: [['p', titolare]], content: 'messaggio-vero',
}, generateSecretKey())
m.invia(['EVENT', wrap])
await attesa(1500)
const esito = m.msgs.find((x) => x[0] === 'OK' && x[1] === wrap.id)
ok('dopo l’inondazione un gift wrap viene ancora accettato', esito?.[2] === true, esito ? (esito[3] || '') : 'nessuna risposta')

// ── 3. Replay di una vecchia versione di un replaceable ───────────────────
const auth = m.msgs.find((x) => x[0] === 'AUTH')
m.invia(['AUTH', finalizeEvent({
  kind: 22242, created_at: Math.floor(Date.now() / 1000),
  tags: [['relay', `http://127.0.0.1:${PORTA}/${titolare}`], ['challenge', auth[1]]], content: '',
}, sk)])
const adesso = Math.floor(Date.now() / 1000)
const nuovo = finalizeEvent({ kind: 10050, created_at: adesso, tags: [['relay', 'wss://nuovo.example']], content: '' }, sk)
const vecchio = finalizeEvent({ kind: 10050, created_at: adesso - 3600, tags: [['relay', 'wss://vecchio.example']], content: '' }, sk)
m.invia(['EVENT', nuovo])
await attesa(800)
m.invia(['EVENT', vecchio]) // chiunque può rigiocarlo: gli eventi del titolare sono pubblici
await attesa(800)
m.invia(['REQ', 'rl', { kinds: [10050], authors: [titolare] }])
await attesa(1500)
const trovati = m.msgs.filter((x) => x[0] === 'EVENT' && x[1] === 'rl').map((x) => x[2])
ok('del 10050 resta una sola versione', trovati.length === 1, `${trovati.length} versioni`)
ok('ed è la più recente', trovati[0]?.id === nuovo.id)
m.ws.close()

console.log(falliti === 0 ? '\nW-SEC-1: tutto OK' : `\nW-SEC-1: ${falliti} controlli falliti`)
process.exit(falliti === 0 ? 0 : 1)
