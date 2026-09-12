// Prova end-to-end del relay inbox dopo il passaggio all'hibernation.
//
// Il typecheck non dice niente su ciò che conta qui: che lo stato per-connessione
// sopravviva nell'attachment invece che in memoria. Questo script fa il giro
// completo — AUTH NIP-42, REQ, EVENT, live broadcast — e verifica che ogni pezzo
// che PRIMA viveva in `this.conns` funzioni ancora.
import { getPublicKey, finalizeEvent } from 'nostr-tools'
import { hexToBytes } from '@noble/hashes/utils.js'

const PORTA = process.argv[2] || '8787'
// Chiave FISSA: il gate dell'entitlement legge il D1, che va popolato prima
// del test — e per popolarlo serve conoscere la pubkey in anticipo.
const sk = hexToBytes('1'.repeat(64))
const pk = getPublicKey(sk)
if (process.argv[3] === '--pubkey') { console.log(pk); process.exit(0) }
const base = `ws://127.0.0.1:${PORTA}/${pk}`

const esiti = []
const ok = (n, c, extra = '') => { esiti.push([c, n, extra]); console.log(`  ${c ? 'OK  ' : 'FAIL'} ${n}${extra ? ' — ' + extra : ''}`) }

function connetti() {
  return new Promise((res, rej) => {
    const ws = new WebSocket(base)
    const msgs = []
    const attese = []
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data)
      msgs.push(m)
      for (let i = attese.length - 1; i >= 0; i--) {
        if (attese[i].pred(m)) { attese[i].res(m); attese.splice(i, 1) }
      }
    }
    ws.onerror = () => rej(new Error('errore socket'))
    ws.onopen = () => res({
      ws, msgs,
      invia: (m) => ws.send(JSON.stringify(m)),
      aspetta: (pred, ms = 4000) => new Promise((r, j) => {
        const g = msgs.find(pred)
        if (g) return r(g)
        const t = setTimeout(() => j(new Error('timeout: ' + pred.toString().slice(0, 60))), ms)
        attese.push({ pred, res: (m) => { clearTimeout(t); r(m) } })
      }),
    })
  })
}

const c = await connetti()

// 1. La sfida NIP-42 arriva subito: è generata in fetch() e messa nell'attachment.
const auth = await c.aspetta((m) => m[0] === 'AUTH')
ok('la sfida AUTH arriva alla connessione', typeof auth[1] === 'string' && auth[1].length > 0)

// 2. REQ prima di autenticarsi deve essere rifiutata (legge `authed` dall'attachment).
c.invia(['REQ', 'sub-anon', { kinds: [1059] }])
const chiusa = await c.aspetta((m) => m[0] === 'CLOSED' && m[1] === 'sub-anon')
ok('REQ senza AUTH viene rifiutata', String(chiusa[2]).includes('auth-required'), chiusa[2])

// 3. AUTH firmata: prova che challenge e selfUrl sopravvivono al giro.
const authEv = finalizeEvent({
  kind: 22242,
  created_at: Math.floor(Date.now() / 1000),
  tags: [['relay', `http://127.0.0.1:${PORTA}/${pk}`], ['challenge', auth[1]]],
  content: '',
}, sk)
c.invia(['AUTH', authEv])
const okAuth = await c.aspetta((m) => m[0] === 'OK' && m[1] === authEv.id)
ok('AUTH accettata (challenge letta dall\'attachment)', okAuth[2] === true, okAuth[3] || '')

// 4. REQ dopo AUTH: `authed` è stato riscritto nell'attachment e riletto.
c.invia(['REQ', 'sub1', { kinds: [1059] }])
const eose = await c.aspetta((m) => m[0] === 'EOSE' && m[1] === 'sub1')
ok('REQ dopo AUTH riceve EOSE', !!eose)

// 5. EVENT + live: la sottoscrizione vive nell'attachment, il broadcast itera
//    getWebSockets(). Se una delle due cose fosse rotta, l'evento non tornerebbe.
const wrap = finalizeEvent({
  kind: 1059,
  created_at: Math.floor(Date.now() / 1000),
  tags: [['p', pk]],
  content: 'ciphertext-finto',
}, sk)
c.invia(['EVENT', wrap])
const okEv = await c.aspetta((m) => m[0] === 'OK' && m[1] === wrap.id)
ok('EVENT accettato', okEv[2] === true, okEv[3] || '')
const live = await c.aspetta((m) => m[0] === 'EVENT' && m[1] === 'sub1' && m[2]?.id === wrap.id)
ok('l\'evento torna sulla sottoscrizione live', !!live)

// 6. CLOSE: rimuove la sub dall'attachment. Dopo, un nuovo evento NON deve tornare.
c.invia(['CLOSE', 'sub1'])
await new Promise((r) => setTimeout(r, 300))
const wrap2 = finalizeEvent({
  kind: 1059, created_at: Math.floor(Date.now() / 1000), tags: [['p', pk]], content: 'secondo',
}, sk)
c.invia(['EVENT', wrap2])
await c.aspetta((m) => m[0] === 'OK' && m[1] === wrap2.id)
await new Promise((r) => setTimeout(r, 400))
ok('dopo CLOSE il live non arriva piu\'', !c.msgs.some((m) => m[0] === 'EVENT' && m[1] === 'sub1' && m[2]?.id === wrap2.id))

// 7. Il rate-limit vive nell'attachment: superata la soglia deve scattare.
//    RATE_MAX = 20 in 10 s.
let limitato = false
for (let i = 0; i < 26; i++) {
  const e = finalizeEvent({
    kind: 1059, created_at: Math.floor(Date.now() / 1000), tags: [['p', pk]], content: 'flood-' + i,
  }, sk)
  c.invia(['EVENT', e])
}
await new Promise((r) => setTimeout(r, 1500))
limitato = c.msgs.some((m) => m[0] === 'OK' && m[2] === false && String(m[3]).includes('rate-limited'))
ok('il rate-limit scatta (finestra persistita nell\'attachment)', limitato)

// 8. Tetto alle sottoscrizioni: MAX_SUBS = 20.
for (let i = 0; i < 24; i++) c.invia(['REQ', 'multi-' + i, { kinds: [1059] }])
await new Promise((r) => setTimeout(r, 800))
const troppe = c.msgs.some((m) => m[0] === 'CLOSED' && String(m[2]).includes('too-many-subscriptions'))
ok('il tetto alle sottoscrizioni scatta', troppe)

c.ws.close()
const falliti = esiti.filter(([c]) => !c).length
console.log(`\n${esiti.length - falliti}/${esiti.length} controlli superati`)
process.exit(falliti ? 1 : 0)
