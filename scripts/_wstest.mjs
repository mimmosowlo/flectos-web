import WebSocket from 'ws'
const PK = '756080ba6223236cde4ff8332943cf9cc5ee9c696cd8fcc50138177b6d0a95f0'
const URL = `wss://inbox.flectos.com/${PK}`
console.log('connetto a', URL)
const t0 = Date.now()
const ws = new WebSocket(URL)
const fine = setTimeout(() => { console.log('  TIMEOUT: nessuna sfida AUTH in 15s'); ws.close(); process.exit(0) }, 15000)
ws.on('open', () => console.log(`  [${Date.now()-t0}ms] WS APERTA`))
ws.on('message', (d) => {
  const s = d.toString()
  console.log(`  [${Date.now()-t0}ms] <<`, s.slice(0, 200))
  try {
    const m = JSON.parse(s)
    if (m[0] === 'AUTH') { console.log('  -> sfida AUTH ricevuta: il relay si comporta bene'); clearTimeout(fine); ws.close(); process.exit(0) }
  } catch {}
})
ws.on('error', (e) => { console.log(`  [${Date.now()-t0}ms] ERRORE:`, e.message); process.exit(0) })
ws.on('close', (c, r) => console.log(`  [${Date.now()-t0}ms] CHIUSA code=${c} reason=${r}`))
