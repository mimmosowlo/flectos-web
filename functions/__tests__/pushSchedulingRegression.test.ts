import { afterEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import { runPushTick } from '../lib/push/tick'

const mocks = vi.hoisted(() => ({ scan: vi.fn(), send: vi.fn() }))
vi.mock('../lib/push/relayScan', () => ({ fetchRecentGiftWrapIds: mocks.scan }))
vi.mock('../lib/push/webpush', () => ({ sendEmptyWebPush: mocks.send }))
const NOW = 1_800_000_000, env = { VAPID_PUBLIC: 'key', VAPID_PRIVATE: 'key' } as never
afterEach(() => { mocks.scan.mockReset(); mocks.send.mockReset(); vi.restoreAllMocks() })
function setup() {
  const h = sqliteD1(), directory = new URL('../../migrations/', import.meta.url)
  for (const file of readdirSync(directory).filter(f => f.endsWith('.sql')).sort()) h.sqlite.exec(readFileSync(new URL(file, directory), 'utf8'))
  const add = (user: number, devices = 1) => {
    const pk = user.toString(16).padStart(64, '0')
    h.sqlite.prepare("INSERT INTO push_relay_snapshots(pubkey_hex,relays_json,updated_at) VALUES(?,'[\"wss://chosen.example\"]',?)").run(pk, NOW)
    for (let d = 0; d < devices; d++) h.sqlite.prepare(
      "INSERT INTO push_subs(pubkey_hex,endpoint,p256dh,auth,created_at) VALUES(?,?,'key','auth',?)",
    ).run(pk, `https://push.example/${user}/${d}`, NOW)
    return pk
  }
  mocks.scan.mockResolvedValue(['event'])
  mocks.send.mockResolvedValue({ ok: true, gone: false })
  return { ...h, add }
}

describe('bounded fair push polling', () => {
  it('defers unsent devices after its time budget and retries without marking them seen', async () => {
    const h = setup()
    let clock = NOW * 1000
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
    try {
      h.add(1, 8)
      mocks.send.mockImplementation(async () => { clock += 45_001; return { ok: true, gone: false } })
      expect(await runPushTick(h.db, env, NOW)).toMatchObject({ push_sent: 1, push_deferred: 7 })
      expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE seen_ids IS NULL').get()!.n).toBe(7)
      mocks.send.mockResolvedValue({ ok: true, gone: false })
      expect(await runPushTick(h.db, env, NOW + 60)).toMatchObject({ push_sent: 7, push_deferred: 0 })
    } finally { h.sqlite.close() }
  })
  it('reaches subscribers beyond the first 200 across ticks', async () => {
    const h = setup()
    try {
      for (let i = 1; i <= 450; i++) h.add(i)
      await runPushTick(h.db, env, NOW, { maxSubrequests: 1000 })
      await runPushTick(h.db, env, NOW + 60, { maxSubrequests: 1000 })
      await runPushTick(h.db, env, NOW + 120, { maxSubrequests: 1000 })
      expect(new Set(mocks.scan.mock.calls.map(c => c[1])).size).toBe(450)
      expect(mocks.send).toHaveBeenCalledTimes(450)
    } finally { h.sqlite.close() }
  })
  it('polls a user once per tick and reaches devices beyond 200 on a later tick', async () => {
    const h = setup()
    try {
      h.add(1, 205)
      await runPushTick(h.db, env, NOW, { maxSubrequests: 1000 })
      expect(mocks.scan).toHaveBeenCalledTimes(1)
      expect(mocks.send).toHaveBeenCalledTimes(200)
      await runPushTick(h.db, env, NOW + 60, { maxSubrequests: 1000 })
      expect(mocks.send).toHaveBeenCalledTimes(205)
    } finally { h.sqlite.close() }
  })
  it('uses bounded concurrency for relay polling and device sends', async () => {
    const h = setup()
    let scans = 0, sends = 0, maxScans = 0, maxSends = 0
    mocks.scan.mockImplementation(async () => {
      maxScans = Math.max(maxScans, ++scans)
      await new Promise(r => setTimeout(r, 2)); scans--
      return ['event']
    })
    mocks.send.mockImplementation(async () => {
      maxSends = Math.max(maxSends, ++sends)
      await new Promise(r => setTimeout(r, 2)); sends--
      return { ok: true, gone: false }
    })
    try {
      for (let i = 1; i <= 8; i++) h.add(i, 8)
      await runPushTick(h.db, env, NOW)
      expect(maxScans).toBeGreaterThan(1)
      expect(maxScans).toBeLessThanOrEqual(4)
      expect(maxSends).toBeGreaterThan(1)
      expect(maxSends).toBeLessThanOrEqual(16)
    } finally { h.sqlite.close() }
  })
  it('does not scan the same user twice in overlapping ticks', async () => {
    const h = setup()
    try {
      for (let i = 1; i <= 8; i++) h.add(i)
      await Promise.all([runPushTick(h.db, env, NOW), runPushTick(h.db, env, NOW)])
      expect(mocks.scan).toHaveBeenCalledTimes(8)
      expect(new Set(mocks.scan.mock.calls.map(c => c[1])).size).toBe(8)
    } finally { h.sqlite.close() }
  })
  it('preserves dedup after transient failure and prunes gone endpoints', async () => {
    const h = setup()
    try {
      h.add(1, 2)
      mocks.send.mockResolvedValueOnce({ ok: false, gone: false }).mockResolvedValueOnce({ ok: false, gone: true })
      expect(await runPushTick(h.db, env, NOW)).toMatchObject({ push_sent: 0, push_pruned: 1 })
      expect(h.sqlite.prepare('SELECT seen_ids FROM push_subs').get()!.seen_ids).toBeNull()
      expect(await runPushTick(h.db, env, NOW + 60)).toMatchObject({ push_sent: 1 })
      expect(JSON.parse(h.sqlite.prepare('SELECT seen_ids FROM push_subs').get()!.seen_ids as string)).toEqual(['event'])
    } finally { h.sqlite.close() }
  })
  it('recovers abandoned leases and never polls relay metadata for Inbox subscribers', async () => {
    const h = setup()
    try {
      const pk = h.add(1)
      h.sqlite.prepare("UPDATE push_poll_schedule SET lease_until=?, lease_token='abandoned'").run(NOW + 120)
      await runPushTick(h.db, env, NOW)
      expect(mocks.scan).not.toHaveBeenCalled()
      await runPushTick(h.db, env, NOW + 121)
      expect(mocks.scan).toHaveBeenCalledTimes(1)
      h.sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,paid_until,created_at,updated_at) VALUES(?,'inbox','base_1y','active',?,0,0)").run(pk, NOW + 10000)
      await runPushTick(h.db, env, NOW + 180)
      expect(mocks.scan).toHaveBeenCalledTimes(1)
      h.sqlite.prepare('DELETE FROM push_subs WHERE pubkey_hex=?').run(pk)
      expect(h.sqlite.prepare('SELECT * FROM push_poll_schedule').all()).toHaveLength(0)
    } finally { h.sqlite.close() }
  })
})
