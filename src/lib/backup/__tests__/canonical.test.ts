// Formato canonico v2 del backup (interop web↔Android). Il restore non deve MAI
// accettare l'identità sbagliata né una versione più nuova senza dirlo chiaro.
// Copre: costruzione, validazione (owner/versione/tabelle), riconoscimento dei
// formati (v2, v1 web, v1 Android, sconosciuto) e cifratura AES-GCM.
import { describe, it, expect, beforeAll } from 'vitest'
import {
  CANONICAL_FORMAT,
  CANONICAL_FORMAT_VERSION,
  buildCanonicalSnapshot,
  validateCanonicalSnapshot,
  detectBackupShape,
  isForeignLegacy,
  encryptCanonicalJson,
  decryptCanonicalJson,
} from '../canonical'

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

function sampleTables() {
  return {
    messages: [{ id: 'm1', conversationId: PK, senderPubkey: PK, content: 'ciao', createdAt: 5, isOwn: true }],
    groups: [{ groupId: 'g1', name: 'gruppo', groupType: 'small', access: 'closed', myRole: 'admin', createdAt: 1, lastMessageAt: 2, unreadCount: 0 }],
    group_members: [{ groupId: 'g1', pubkey: PK, role: 'admin', addedAt: 1 }],
    group_keys: [{ groupId: 'g1', keyVersion: 1, keyHex: 'f'.repeat(64) }],
    contacts: [{ pubkey: PK, nickname: 'me' }],
    blocked_users: [{ pubkey: 'b'.repeat(64), blockedAt: 0 }],
    deleted_messages: [{ rumorId: 'r1', deleterPubkey: PK }],
    ephemeral_timers: [{ peerPubkey: 'b'.repeat(64), seconds: 60, updatedAt: 9 }],
    saved_contacts: [{ pubkey: 'b'.repeat(64), savedAt: 0 }],
    hidden_messages: [{ messageId: 'm0', ownerPubkey: PK }],
    calls: [{ callId: 'c1', conversationId: 'b'.repeat(64), peerPubkey: 'b'.repeat(64), direction: 'in' as const, outcome: 'missed' as const, media: 'video' as const, startedAt: 100, durationSec: 0, relayUsed: false }],
    pinned_messages: [{ conversationId: 'b'.repeat(64), targetId: 'm1', pinned: true, updatedAt: 120, pinnedBy: PK }],
    reactions: [{ rumorId: 'm1', context: `dm:${'b'.repeat(64)}`, senderPubkey: PK, emoji: '👍', ts: 130 }],
  }
}

describe('buildCanonicalSnapshot', () => {
  it('marker di formato, versione 2, pubkey lowercased, platform web', () => {
    const s = buildCanonicalSnapshot({ pubkey: PK.toUpperCase(), dbVersion: 4, platform: 'web', createdAt: 123, tables: sampleTables() })
    expect(s.format).toBe(CANONICAL_FORMAT)
    expect(s.formatVersion).toBe(CANONICAL_FORMAT_VERSION)
    expect(s.pubkey).toBe(PK)
    expect(s.platform).toBe('web')
    expect(s.dbVersion).toBe(4)
    expect(s.tables.messages).toHaveLength(1)
  })
})

describe('validateCanonicalSnapshot', () => {
  const good = () => buildCanonicalSnapshot({ pubkey: PK, dbVersion: 4, platform: 'web', createdAt: 1, tables: sampleTables() })

  it('snapshot valido con owner corretto', () => {
    expect(validateCanonicalSnapshot(good(), PK).ok).toBe(true)
  })
  it('owner diverso -> pubkey_mismatch', () => {
    expect(validateCanonicalSnapshot(good(), 'b'.repeat(64))).toMatchObject({ ok: false, reason: 'pubkey_mismatch' })
  })
  it('marker di formato assente -> unknown_format', () => {
    const bad = { ...good() } as Record<string, unknown>
    delete bad.format
    expect(validateCanonicalSnapshot(bad, PK)).toMatchObject({ ok: false, reason: 'unknown_format' })
  })
  it('tabelle conversazionali mancanti -> bad_tables', () => {
    const bad = { ...good(), tables: { messages: [] } }
    expect(validateCanonicalSnapshot(bad, PK)).toMatchObject({ ok: false, reason: 'bad_tables' })
  })
  it('tabella opzionale non-array -> bad_tables', () => {
    const bad = { ...good(), tables: { ...sampleTables(), contacts: 'no' } }
    expect(validateCanonicalSnapshot(bad, PK)).toMatchObject({ ok: false, reason: 'bad_tables' })
    const badCalls = { ...good(), tables: { ...sampleTables(), calls: 'no' } }
    expect(validateCanonicalSnapshot(badCalls, PK)).toMatchObject({ ok: false, reason: 'bad_tables' })
    const badPinned = { ...good(), tables: { ...sampleTables(), pinned_messages: 'no' } }
    expect(validateCanonicalSnapshot(badPinned, PK)).toMatchObject({ ok: false, reason: 'bad_tables' })
    const badReactions = { ...good(), tables: { ...sampleTables(), reactions: 'no' } }
    expect(validateCanonicalSnapshot(badReactions, PK)).toMatchObject({ ok: false, reason: 'bad_tables' })
  })
  it('snapshot senza tabelle opzionali calls/pinned_messages/reactions resta valido (retrocompatibilità)', () => {
    const t = sampleTables() as Record<string, unknown>
    delete t.calls
    delete t.pinned_messages
    delete t.reactions
    const old = buildCanonicalSnapshot({ pubkey: PK, dbVersion: 4, platform: 'web', createdAt: 1, tables: t as never })
    expect(validateCanonicalSnapshot(old, PK).ok).toBe(true)
  })
  it('non-oggetto -> not_object', () => {
    expect(validateCanonicalSnapshot(null, PK)).toMatchObject({ ok: false, reason: 'not_object' })
  })
})

describe('detectBackupShape', () => {
  it('v2 canonico', () => {
    const s = buildCanonicalSnapshot({ pubkey: PK, dbVersion: 4, platform: 'android', tables: sampleTables() })
    expect(detectBackupShape(s)).toBe('canonical-v2')
  })
  it('v1 web (flat, campo v)', () => {
    expect(detectBackupShape({ v: 1, dbVersion: 4, pubkey: PK, createdAt: 1, tables: { messages: [], groups: [], groupMembers: [], groupKeys: [] } })).toBe('legacy-web-v1')
  })
  it('v1 Android (envelope con snapshot)', () => {
    expect(detectBackupShape({ formatVersion: 1, snapshot: { pubkey: PK, tables: {} } })).toBe('legacy-android-v1')
  })
  it('sconosciuto', () => {
    expect(detectBackupShape({ hello: 1 })).toBe('unknown')
    expect(detectBackupShape(null)).toBe('unknown')
  })
  it('isForeignLegacy: il v1 dell\'altra piattaforma', () => {
    expect(isForeignLegacy('legacy-android-v1', 'web')).toBe(true)
    expect(isForeignLegacy('legacy-web-v1', 'web')).toBe(false)
    expect(isForeignLegacy('legacy-web-v1', 'android')).toBe(true)
    expect(isForeignLegacy('canonical-v2', 'android')).toBe(false)
  })
})

describe('encrypt/decrypt canonico', () => {
  it('roundtrip senza perdita', async () => {
    const snap = buildCanonicalSnapshot({ pubkey: PK, dbVersion: 4, platform: 'web', createdAt: 7, tables: sampleTables() })
    const bytes = await encryptCanonicalJson(snap, key)
    const back = await decryptCanonicalJson(bytes, key)
    expect(back).toEqual(snap)
  })
  it('chiave errata -> throw', async () => {
    const snap = buildCanonicalSnapshot({ pubkey: PK, dbVersion: 4, platform: 'web', tables: sampleTables() })
    const bytes = await encryptCanonicalJson(snap, key)
    await expect(decryptCanonicalJson(bytes, key2)).rejects.toThrow()
  })
  it('blob manomesso -> throw (AES-GCM autentica)', async () => {
    const snap = buildCanonicalSnapshot({ pubkey: PK, dbVersion: 4, platform: 'web', tables: sampleTables() })
    const bytes = await encryptCanonicalJson(snap, key)
    bytes[bytes.length - 1] ^= 0xff
    await expect(decryptCanonicalJson(bytes, key)).rejects.toThrow()
  })
})
