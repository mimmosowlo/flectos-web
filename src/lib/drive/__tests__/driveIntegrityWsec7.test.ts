// W-SEC-7 (audit 2026-12-05): integrità e validazione chunk di Drive/Share,
// più validazione URL e sanitizzazione MIME sugli allegati chat legacy.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { encryptBytes, encryptJson, exportKeyB64, generateFileKey } from '../../crypto/blobCrypto'
import { resolveShare, SHARE_VERSION } from '../share'
import { downloadChunks, downloadFileBlob } from '../driveService'
import type { DriveEntry } from '../manifest'

function b64ToUrl(b64: string): string {
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('W-SEC-7: integrità Drive/Share e allegati legacy', () => {
  it('resolveShare rifiuta un ShareDescriptor con chunk sha256 non HEX64 (path injection)', async () => {
    const shareKey = await generateFileKey()
    const fileKey = await generateFileKey()
    const desc = {
      v: SHARE_VERSION,
      name: 'doc.pdf',
      mime: 'application/pdf',
      size: 10,
      chunks: [{ sha256: '../../api/internal', size: 10 }],
      fileKey: await exportKeyB64(fileKey),
    }
    const raw = await encryptJson(desc, shareKey)
    const sha = bytesToHex(sha256(raw))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(raw as BodyInit, { status: 200 })))

    await expect(
      resolveShare(sha, b64ToUrl(await exportKeyB64(shareKey)), 'https://blossom.example'),
    ).rejects.toThrow()
  })

  it('resolveShare rifiuta un descriptor sostituito dal server (SHA-256 diverso dal link)', async () => {
    const shareKey = await generateFileKey()
    const fileKey = await generateFileKey()
    const desc = {
      v: SHARE_VERSION,
      name: 'ok.txt',
      mime: 'text/plain',
      size: 5,
      chunks: [{ sha256: 'a'.repeat(64), size: 5 }],
      fileKey: await exportKeyB64(fileKey),
    }
    const raw = await encryptJson(desc, shareKey)
    const fakeSha = 'b'.repeat(64)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(raw as BodyInit, { status: 200 })))

    await expect(
      resolveShare(fakeSha, b64ToUrl(await exportKeyB64(shareKey)), 'https://blossom.example'),
    ).rejects.toThrow()
  })

  it('downloadChunks rifiuta un hash non HEX64 senza fare fetch e imposta no-referrer sui fetch validi', async () => {
    const key = await generateFileKey()
    const keyB64 = await exportKeyB64(key)
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    await expect(
      downloadChunks([{ sha256: '../escape', size: 4 }], keyB64, 'text/plain', 'https://blossom.example'),
    ).rejects.toThrow()
    expect(fetchSpy).not.toHaveBeenCalled()

    const ct = await encryptBytes(new TextEncoder().encode('ciao'), key)
    const sha = bytesToHex(sha256(ct))
    fetchSpy.mockResolvedValueOnce(new Response(ct as BodyInit, { status: 200 }))
    const blob = await downloadChunks([{ sha256: sha, size: 4 }], keyB64, 'text/plain', 'https://blossom.example')
    expect(await blob.text()).toBe('ciao')
    expect(fetchSpy).toHaveBeenCalledWith(`https://blossom.example/${sha}`, { referrerPolicy: 'no-referrer' })
  })

  it('downloadChunks blocca lo scambio/riordino di chunk da parte di un server Blossom ostile', async () => {
    const key = await generateFileKey()
    const keyB64 = await exportKeyB64(key)
    const ct0 = await encryptBytes(new TextEncoder().encode('parte-0'), key)
    const ct1 = await encryptBytes(new TextEncoder().encode('parte-1'), key)
    const sha0 = bytesToHex(sha256(ct0))
    const sha1 = bytesToHex(sha256(ct1))
    // Il server ostile restituisce il ciphertext valido di chunk 1 quando gli chiediamo chunk 0.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ct1 as BodyInit, { status: 200 })))

    await expect(
      downloadChunks(
        [{ sha256: sha0, size: 7 }, { sha256: sha1, size: 7 }],
        keyB64,
        'text/plain',
        'https://blossom.example',
      ),
    ).rejects.toThrow()
  })

  it('downloadFileBlob su allegati chat legacy rifiuta URL non HTTP(S), usa no-referrer e sanitizza MIME attivi', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const badEntry: DriveEntry = {
      id: '1', name: 'x', folder: '/', mime: 'text/html', size: 10, createdAt: 1, key: '', chunks: [],
      chat: { sha256: 'c'.repeat(64), server: 'https://blossom.example', size: 10, url: '/api/private' },
    }
    await expect(downloadFileBlob(badEntry)).rejects.toThrow()
    expect(fetchSpy).not.toHaveBeenCalled()

    const svgEntry: DriveEntry = {
      id: '2', name: 'evil.svg', folder: '/', mime: 'image/svg+xml', size: 12, createdAt: 1, key: '', chunks: [],
      chat: { sha256: 'd'.repeat(64), server: 'https://blossom.example', size: 12, url: 'https://cdn.example/evil.svg' },
    }
    fetchSpy.mockResolvedValueOnce(new Response('<svg onload=alert(1)/>', { status: 200, headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' } }))
    const blob = await downloadFileBlob(svgEntry)
    expect(fetchSpy).toHaveBeenCalledWith('https://cdn.example/evil.svg', { referrerPolicy: 'no-referrer' })
    expect(blob.type).toBe('application/octet-stream')
  })

  it('resolveShare sanitizes BiDi RTLO and traversal filenames [SEC-10]', async () => {
    const shareKey = await generateFileKey()
    const fileKey = await generateFileKey()
    const desc = {
      v: SHARE_VERSION,
      name: '../../invoice\u202efdp.exe',
      mime: 'application/octet-stream',
      size: 10,
      chunks: [{ sha256: 'a'.repeat(64), size: 10 }],
      fileKey: await exportKeyB64(fileKey),
    }
    const raw = await encryptJson(desc, shareKey)
    const sha = bytesToHex(sha256(raw))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(raw as BodyInit, { status: 200 })))

    const resolved = await resolveShare(sha, b64ToUrl(await exportKeyB64(shareKey)), 'https://blossom.example')
    expect(resolved.desc.name).toBe('invoicefdp.exe')
  })
})
