// L2 rollback: se il blob manifest CORRENTE è illeggibile, loadManifest deve
// tornare automaticamente al manifest PRECEDENTE (pointer.prev). Mock del fetch
// puntatore + rete Blossom; crypto reale (encrypt/decrypt del manifest).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { emptyManifest, addEntry, encryptManifest, type DriveManifest } from '../manifest'

// --- mock delle dipendenze di rete/identità di driveService ---
const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])

const SERVER = 'https://blossom.example'
const CUR = 'a'.repeat(64)
const PREV = 'b'.repeat(64)

// fetch mock: mappa sha → risposta (bytes o 404).
const blobs = new Map<string, Uint8Array>()
// Se true, l'upload "corrompe" ciò che stocca (simula server/rete rotti) → la
// verifica read-after-write deve fallire.
let corruptUpload = false

const pointerState: { value: unknown } = { value: null }
vi.mock('../pointer', () => ({
  fetchDrivePointerEx: vi.fn(async () => pointerState.value),
  publishDrivePointer: vi.fn(async () => {}),
}))
vi.mock('../../crypto/keys', () => ({ getDbKey: () => key }))
vi.mock('../../../store/authStore', () => ({
  useAuthStore: { getState: () => ({ publicKey: 'p'.repeat(64), loginMethod: 'nsec' }) },
}))
vi.mock('../../../store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ blossomServer: SERVER }) },
}))
vi.mock('../../nostr/blossom', () => ({
  uploadBlobBlossom: vi.fn(async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const sha = bytesToHex(sha256(bytes))
    blobs.set(sha, corruptUpload ? new Uint8Array([0, 0, 0, 0]) : bytes)
    return `${SERVER}/${sha}`
  }),
  deleteBlobBlossom: vi.fn(async () => {}),
}))
// La chiave canonica del Drive (escrow-first) è isolata: questo test verifica il
// rollback L2, non la convergenza. resolveDriveDbKey ritorna la chiave del test e
// la convergenza (L3) non trova candidate utili → restituisce null.
vi.mock('../driveDbKey', () => ({
  resolveDriveDbKey: vi.fn(async () => key),
  driveKeyAvailable: () => true,
  convergeOnCurrentPointer: vi.fn(async () => null),
}))

vi.stubGlobal('fetch', vi.fn(async (url: string) => {
  const sha = url.split('/').pop()!
  const b = blobs.get(sha)
  if (!b) return { ok: false, status: 404 } as Response
  return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) } as Response
}))

const { loadManifest, putManifest } = await import('../driveService')
const { publishDrivePointer } = await import('../pointer')

async function encrypted(m: DriveManifest): Promise<Uint8Array> {
  return encryptManifest(m, key)
}

beforeEach(() => {
  blobs.clear()
  pointerState.value = null
  corruptUpload = false
  vi.mocked(publishDrivePointer).mockClear()
})

describe('loadManifest, rollback (L2)', () => {
  it('usa il corrente quando è leggibile', async () => {
    const good = addEntry(emptyManifest(), { id: 'x', name: 'f', folder: '/', size: 1, mime: 't', createdAt: 1, key: 'k', chunks: [{ sha256: 'c'.repeat(64), size: 1 }] })
    const enc = await encrypted(good)
    const curSha = bytesToHex(sha256(enc))
    blobs.set(curSha, enc)
    pointerState.value = { status: 'ok', pointer: { sha256: curSha, server: SERVER, prev: { sha256: PREV, server: SERVER } } }
    const r = await loadManifest()
    expect(r.ok).toBe(true)
    if (r.ok) { expect(r.sha).toBe(curSha); expect(r.rolledBack).toBeFalsy(); expect(r.prevSha).toBe(PREV) }
  })

  it('rollback al precedente se il corrente è corrotto', async () => {
    const good = addEntry(emptyManifest(), { id: 'y', name: 'g', folder: '/', size: 1, mime: 't', createdAt: 1, key: 'k', chunks: [{ sha256: 'd'.repeat(64), size: 1 }] })
    const prevEnc = await encrypted(good)
    const prevSha = bytesToHex(sha256(prevEnc))
    blobs.set(CUR, new Uint8Array([1, 2, 3, 4, 5])) // spazzatura non decifrabile
    blobs.set(prevSha, prevEnc)
    pointerState.value = { status: 'ok', pointer: { sha256: CUR, server: SERVER, prev: { sha256: prevSha, server: SERVER } } }
    const r = await loadManifest()
    expect(r.ok).toBe(true)
    if (r.ok) { expect(r.sha).toBe(prevSha); expect(r.rolledBack).toBe(true); expect(r.manifest.files[0].id).toBe('y') }
  })

  it('rifiuta un manifest sostituito dal server (SHA-256 mismatch) [SEC-09]', async () => {
    const stale = addEntry(emptyManifest(), { id: 'old', name: 'old', folder: '/', size: 1, mime: 't', createdAt: 1, key: 'k', chunks: [] })
    blobs.set(CUR, await encrypted(stale)) // blob valido ma con sha diverso da CUR
    pointerState.value = { status: 'ok', pointer: { sha256: CUR, server: SERVER } }
    const r = await loadManifest()
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('invalid')
  })

  it('invalid se sia corrente sia precedente sono illeggibili', async () => {
    blobs.set(CUR, new Uint8Array([9, 9, 9]))
    // PREV assente (404)
    pointerState.value = { status: 'ok', pointer: { sha256: CUR, server: SERVER, prev: { sha256: PREV, server: SERVER } } }
    const r = await loadManifest()
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('invalid')
  })

  it('puntatore illeggibile → invalid (mai vuoto, L4)', async () => {
    pointerState.value = { status: 'unreadable' }
    const r = await loadManifest()
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('invalid')
  })

  it('puntatore assente → no-pointer (drive nuovo)', async () => {
    pointerState.value = { status: 'absent' }
    const r = await loadManifest()
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('no-pointer')
  })
})

describe('putManifest, verify-before-commit (L1)', () => {
  const m = addEntry(emptyManifest(), { id: 'z', name: 'h', folder: '/', size: 1, mime: 't', createdAt: 1, key: 'k', chunks: [] })

  it('scrittura sana: verifica ok → pubblica il puntatore', async () => {
    const sha = await putManifest(m)
    expect(sha).toMatch(/^[0-9a-f]{64}$/)
    expect(vi.mocked(publishDrivePointer)).toHaveBeenCalledTimes(1)
  })

  it('scrittura corrotta: la verifica fallisce → NON pubblica il puntatore (mai brick)', async () => {
    corruptUpload = true
    await expect(putManifest(m)).rejects.toThrow()
    expect(vi.mocked(publishDrivePointer)).not.toHaveBeenCalled()
  })

  it('passa prev nel puntatore quando fornito', async () => {
    await putManifest(m, { sha256: PREV, server: SERVER })
    const arg = vi.mocked(publishDrivePointer).mock.calls[0][1]
    expect(arg.prev).toEqual({ sha256: PREV, server: SERVER })
  })
})
