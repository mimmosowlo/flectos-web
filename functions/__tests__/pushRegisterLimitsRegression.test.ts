// W-SEC-3 (audit 2026-12-05): /api/push/register non aveva né rate-limit né
// tetto ai dispositivi. Le chiavi Nostr sono gratis, quindi chiunque poteva
// riempire push_subs di endpoint e consumare il budget di tempo del tick, che è
// globale. Qui si chiama il VERO handler su un D1 SQLite con le migrazioni vere.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { onRequestPost, MAX_DEVICES_PER_PUBKEY } from '../api/push/register'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'

async function request(key: Uint8Array, endpoint: string, ip = '203.0.113.7') {
  const url = 'https://flectos.test/api/push/register'
  const body = JSON.stringify({ subscription: { endpoint, keys: { p256dh: 'key', auth: 'auth' } } })
  const payload = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))).toString('hex')
  const auth = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: '',
    tags: [['u', url], ['method', 'POST'], ['payload', payload], ['nonce', crypto.randomUUID()]] }, key)
  return new Request(url, { method: 'POST', body, headers: {
    Authorization: `Nostr ${btoa(JSON.stringify(auth))}`, 'CF-Connecting-IP': ip,
  } })
}

function setup() {
  const h = sqliteD1()
  for (const file of ['0001_create_names.sql', '0009_create_push_subs.sql', '0013_rate_limits.sql', '0019_push_relay_snapshots.sql', '0021_push_poll_schedule.sql']) {
    h.sqlite.exec(readFileSync(new URL(`../../migrations/${file}`, import.meta.url), 'utf8'))
  }
  return h
}

const registra = async (db: unknown, key: Uint8Array, endpoint: string, ip?: string) =>
  (await onRequestPost({ request: await request(key, endpoint, ip), env: { DB: db } } as never)).status

describe('W-SEC-3: limiti su /api/push/register', () => {
  it('una sola identità conserva al massimo MAX_DEVICES_PER_PUBKEY dispositivi, i più recenti', async () => {
    const { db, sqlite } = setup()
    const key = generateSecretKey()
    for (let i = 0; i < MAX_DEVICES_PER_PUBKEY + 4; i++) {
      // IP diversi: qui si misura il tetto ai dispositivi, non il rate-limit.
      expect(await registra(db, key, `https://push.example/d${i}`, `198.51.100.${i}`)).toBe(201)
    }
    const righe = sqlite.prepare('SELECT endpoint FROM push_subs WHERE pubkey_hex = ?').all(getPublicKey(key)) as { endpoint: string }[]
    expect(righe).toHaveLength(MAX_DEVICES_PER_PUBKEY)
    expect(righe.map(r => r.endpoint)).toContain(`https://push.example/d${MAX_DEVICES_PER_PUBKEY + 3}`)
  })

  it('molte chiavi gratuite dallo stesso IP vengono fermate', async () => {
    const { db, sqlite } = setup()
    const esiti: number[] = []
    for (let i = 0; i < 70; i++) esiti.push(await registra(db, generateSecretKey(), `https://push.example/k${i}`))
    expect(esiti.filter(s => s === 201)).toHaveLength(60)
    expect(esiti.filter(s => s === 429)).toHaveLength(10)
    expect((sqlite.prepare('SELECT COUNT(*) AS n FROM push_subs').get() as { n: number }).n).toBe(60)
  })

  it('la stessa identità da IP diversi viene fermata dal limite per chiave', async () => {
    const { db } = setup()
    const key = generateSecretKey()
    const esiti: number[] = []
    for (let i = 0; i < 25; i++) esiti.push(await registra(db, key, `https://push.example/r${i}`, `192.0.2.${i}`))
    expect(esiti.filter(s => s === 201)).toHaveLength(20)
    expect(esiti.slice(20).every(s => s === 429)).toBe(true)
  })

  // Revisione Gemini su a5c53e8a: si potava per data della PRIMA registrazione.
  it('oltre il tetto esce un browser abbandonato, non il telefono che riceve ogni giorno', async () => {
    const { db, sqlite } = setup()
    const key = generateSecretKey()
    const pk = getPublicKey(key)
    const adesso = Math.floor(Date.now() / 1000)
    const ins = sqlite.prepare('INSERT INTO push_subs (pubkey_hex, endpoint, p256dh, auth, created_at, last_push_at) VALUES (?, ?, ?, ?, ?, ?)')
    // Il telefono: registrato tre mesi fa, ha ricevuto un push un minuto fa.
    ins.run(pk, 'https://push.example/telefono', 'k', 'a', adesso - 90 * 86400, adesso - 60)
    // Browser provati un mese fa e mai più usati.
    for (let i = 0; i < MAX_DEVICES_PER_PUBKEY - 1; i++) ins.run(pk, `https://push.example/vecchio${i}`, 'k', 'a', adesso - 30 * 86400 + i, null)
    expect(await registra(db, key, 'https://push.example/nuovo')).toBe(201)
    const rimasti = (sqlite.prepare('SELECT endpoint FROM push_subs WHERE pubkey_hex = ?').all(pk) as { endpoint: string }[]).map(r => r.endpoint)
    expect(rimasti).toHaveLength(MAX_DEVICES_PER_PUBKEY)
    expect(rimasti).toContain('https://push.example/telefono')
    expect(rimasti).toContain('https://push.example/nuovo')
    expect(rimasti).not.toContain('https://push.example/vecchio0')
  })

  it('il dispositivo appena registrato non esce mai, nemmeno a parità di secondo', async () => {
    const { db, sqlite } = setup()
    const key = generateSecretKey()
    const pk = getPublicKey(key)
    const adesso = Math.floor(Date.now() / 1000)
    const ins = sqlite.prepare('INSERT INTO push_subs (pubkey_hex, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)')
    for (let i = 0; i < MAX_DEVICES_PER_PUBKEY; i++) ins.run(pk, `https://push.example/a${i}`, 'k', 'a', adesso)
    expect(await registra(db, key, 'https://push.example/zzz')).toBe(201)
    const rimasti = (sqlite.prepare('SELECT endpoint FROM push_subs WHERE pubkey_hex = ?').all(pk) as { endpoint: string }[]).map(r => r.endpoint)
    expect(rimasti).toContain('https://push.example/zzz')
  })
})
