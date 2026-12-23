// Lo snapshot è il backup: se il roundtrip perde dati o accetta il blob di
// un'altra identità, il restore corrompe il DB. Copre roundtrip cifrato, chiave
// errata, manomissione (AES-GCM) e validazione owner/formato.
import { describe, it, expect, beforeAll } from 'vitest'
import { buildSnapshot, encryptSnapshot, decryptSnapshot, validateSnapshot, BACKUP_FORMAT_VERSION } from '../snapshot'

const PK = 'a'.repeat(64)

async function genKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

let key: CryptoKey
let key2: CryptoKey
beforeAll(async () => {
  key = await genKey()
  key2 = await genKey()
})

const sampleInput = () => ({
  pubkey: PK,
  dbVersion: 3,
  createdAt: 1700000000,
  messages: [{ id: 'm1', conversationId: 'c1', createdAt: 5 }, { id: 'm2', conversationId: 'c1', createdAt: 6 }],
  groups: [{ groupId: 'g1', lastMessageAt: 10 }],
  groupMembers: [{ groupId: 'g1', pubkey: PK }],
  groupKeys: [{ groupId: 'g1', keyVersion: 1 }],
})

describe('buildSnapshot', () => {
  it('produce formato v1 con pubkey lowercased e le 4 tabelle', () => {
    const s = buildSnapshot({ ...sampleInput(), pubkey: PK.toUpperCase() })
    expect(s.v).toBe(BACKUP_FORMAT_VERSION)
    expect(s.pubkey).toBe(PK)
    expect(s.dbVersion).toBe(3)
    expect(s.tables.messages).toHaveLength(2)
    expect(s.tables.groupKeys).toHaveLength(1)
  })
})

describe('encrypt/decrypt roundtrip', () => {
  it('decrypt(encrypt(x)) == x (nessuna perdita)', async () => {
    const snap = buildSnapshot(sampleInput())
    const bytes = await encryptSnapshot(snap, key)
    const back = await decryptSnapshot(bytes, key)
    expect(back).toEqual(snap)
  })

  it('IV casuale: due cifrature dello stesso snapshot differiscono', async () => {
    const snap = buildSnapshot(sampleInput())
    const a = await encryptSnapshot(snap, key)
    const b = await encryptSnapshot(snap, key)
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false)
  })

  it('chiave errata -> throw (non leggibile)', async () => {
    const bytes = await encryptSnapshot(buildSnapshot(sampleInput()), key)
    await expect(decryptSnapshot(bytes, key2)).rejects.toThrow()
  })

  it('blob manomesso -> throw (AES-GCM autentica)', async () => {
    const bytes = await encryptSnapshot(buildSnapshot(sampleInput()), key)
    bytes[bytes.length - 1] ^= 0xff // flip ultimo byte del ciphertext
    await expect(decryptSnapshot(bytes, key)).rejects.toThrow()
  })

  it('blob troppo corto -> throw', async () => {
    await expect(decryptSnapshot(new Uint8Array(5), key)).rejects.toThrow()
  })
})

describe('validateSnapshot', () => {
  it('snapshot valido con owner corretto', () => {
    const r = validateSnapshot(buildSnapshot(sampleInput()), PK)
    expect(r.ok).toBe(true)
  })
  it('owner diverso -> pubkey_mismatch (no restore di un\'altra identita\')', () => {
    const r = validateSnapshot(buildSnapshot(sampleInput()), 'b'.repeat(64))
    expect(r).toMatchObject({ ok: false, reason: 'pubkey_mismatch' })
  })
  it('versione non supportata -> unsupported_version', () => {
    const bad = { ...buildSnapshot(sampleInput()), v: 99 }
    expect(validateSnapshot(bad, PK)).toMatchObject({ ok: false, reason: 'unsupported_version' })
  })
  it('tabelle mancanti -> bad_tables', () => {
    const bad = { v: 1, dbVersion: 3, pubkey: PK, createdAt: 1, tables: { messages: [], groups: [] } }
    expect(validateSnapshot(bad, PK)).toMatchObject({ ok: false, reason: 'bad_tables' })
  })
  it('non-oggetto -> not_object', () => {
    expect(validateSnapshot(null, PK)).toMatchObject({ ok: false, reason: 'not_object' })
  })
})
