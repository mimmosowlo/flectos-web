import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, beforeEach } from 'vitest'
import { nip19 } from 'nostr-tools'
import {
  MAX_SHARED_FILES,
  SHARE_TARGET_PATH,
  SHARE_TARGET_TTL_MS,
  composeSharedText,
  extractShareFromFormData,
  extractShareFromSearchParams,
  isShareRecordExpired,
  isShareTargetPath,
} from '../shareTargetPolicy'
import {
  extractSharedContact,
  normalizeSharedFiles,
  recordToPayload,
} from '../incomingShare'
import { useIncomingShareStore } from '../../../store/incomingShareStore'

const SAMPLE_NPUB = nip19.npubEncode('1'.repeat(64))

describe('manifest share_target', () => {
  it('declares Web Share Target Level 2 accepting all file types via multipart POST', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), 'public/manifest.json'), 'utf8'),
    ) as {
      share_target?: {
        action?: string
        method?: string
        enctype?: string
        params?: {
          title?: string
          text?: string
          url?: string
          files?: Array<{ name?: string; accept?: string[] }>
        }
      }
    }
    expect(manifest.share_target).toBeDefined()
    expect(manifest.share_target?.action).toBe(SHARE_TARGET_PATH)
    expect(manifest.share_target?.method).toBe('POST')
    expect(manifest.share_target?.enctype).toBe('multipart/form-data')
    expect(manifest.share_target?.params?.title).toBe('title')
    expect(manifest.share_target?.params?.text).toBe('text')
    expect(manifest.share_target?.params?.url).toBe('url')
    expect(manifest.share_target?.params?.files).toEqual([
      { name: 'files', accept: ['*/*'] },
    ])
  })
})

describe('shareTargetPolicy', () => {
  it('matches /share-target strictly', () => {
    expect(isShareTargetPath('/share-target')).toBe(true)
    expect(isShareTargetPath('/share-target/')).toBe(true)
    expect(isShareTargetPath('/share-target-other')).toBe(false)
    expect(isShareTargetPath('/s/abc')).toBe(false)
  })

  it('composes title, text, and url without duplicates', () => {
    expect(composeSharedText({})).toBe('')
    expect(composeSharedText({ title: 'Article', url: 'https://example.org' })).toBe(
      'Article\nhttps://example.org',
    )
    expect(
      composeSharedText({
        title: 'Article',
        text: 'Read Article at https://example.org',
        url: 'https://example.org',
      }),
    ).toBe('Read Article at https://example.org')
  })

  it('extracts form data, drops empty placeholders, and caps files', () => {
    const empty = new FormData()
    empty.append('files', new File([], '', { type: 'application/octet-stream' }))
    expect(extractShareFromFormData(empty, 1000)).toBeNull()

    const fd = new FormData()
    fd.append('title', 'Docs')
    fd.append('text', 'Batch')
    for (let i = 0; i < MAX_SHARED_FILES + 3; i++) {
      fd.append('files', new File([`content-${i}`], `doc-${i}.txt`, { type: 'text/plain' }))
    }
    const rec = extractShareFromFormData(fd, 1234)
    expect(rec).not.toBeNull()
    expect(rec?.createdAt).toBe(1234)
    expect(rec?.files).toHaveLength(MAX_SHARED_FILES)
    expect(rec?.truncatedCount).toBe(3)
    expect(rec?.title).toBe('Docs')
    expect(rec?.text).toBe('Batch')
  })

  it('extracts text/url from search params and checks TTL expiry', () => {
    expect(extractShareFromSearchParams(new URLSearchParams(), 1000)).toBeNull()
    const rec = extractShareFromSearchParams(
      new URLSearchParams({ title: 'Note', url: 'https://example.org/a' }),
      5000,
    )
    expect(rec).toEqual({
      createdAt: 5000,
      title: 'Note',
      text: '',
      url: 'https://example.org/a',
      files: [],
      truncatedCount: 0,
    })
    expect(isShareRecordExpired({ createdAt: 5000 }, 5000 + SHARE_TARGET_TTL_MS)).toBe(false)
    expect(isShareRecordExpired({ createdAt: 5000 }, 5000 + SHARE_TARGET_TTL_MS + 1)).toBe(true)
    expect(isShareRecordExpired({ createdAt: Number.NaN }, 5000)).toBe(true)
  })
})

describe('incomingShare helpers', () => {
  it('recognizes pubkey and group invite contacts, ignores plain URLs and emails', () => {
    expect(extractSharedContact(`nostr:${SAMPLE_NPUB}`)).toBe(`nostr:${SAMPLE_NPUB}`)
    expect(extractSharedContact(SAMPLE_NPUB)).toBe(SAMPLE_NPUB)
    expect(
      extractSharedContact('https://flectos.com/#/group/join?id=abc123&admin=' + 'a'.repeat(64)),
    ).toContain('/group/join')
    expect(extractSharedContact('https://example.org/post')).toBeNull()
    expect(extractSharedContact('alice@example.org')).toBeNull()
    expect(extractSharedContact('hello world')).toBeNull()
  })

  it('sanitizes filenames and normalizes unknown MIME types to octet-stream', () => {
    const raw = [
      new File(['abc'], '../../secret\u202Egpj.exe', { type: '*/*' }),
      new File(['def'], 'CON.txt', { type: '' }),
    ]
    const normalized = normalizeSharedFiles(raw)
    expect(normalized[0].name).toBe('secretgpj.exe')
    expect(normalized[0].type).toBe('application/octet-stream')
    expect(normalized[1].name).toBe('_CON.txt')
    expect(normalized[1].type).toBe('application/octet-stream')
  })

  it('converts stored share records into typed payloads', () => {
    expect(
      recordToPayload({ createdAt: 1, title: '', text: '', url: '', files: [], truncatedCount: 0 }),
    ).toBeNull()
    expect(
      recordToPayload({
        createdAt: 1,
        title: 'Link',
        text: '',
        url: 'https://example.org',
        files: [],
        truncatedCount: 0,
      }),
    ).toEqual({ kind: 'text', text: 'Link\nhttps://example.org' })
    const filePayload = recordToPayload({
      createdAt: 1,
      title: 'Backup',
      text: '',
      url: '',
      files: [new File(['x'], 'archive.7z', { type: 'application/x-7z-compressed' })],
      truncatedCount: 2,
    })
    expect(filePayload?.kind).toBe('files')
    if (filePayload?.kind === 'files') {
      expect(filePayload.caption).toBe('Backup')
      expect(filePayload.truncatedCount).toBe(2)
      expect(filePayload.files[0].name).toBe('archive.7z')
    }
  })
})

describe('useIncomingShareStore lifecycle', () => {
  beforeEach(() => {
    useIncomingShareStore.getState().clearAll()
  })

  it('dispatches and consumes chat, group, drive, and contact shares once', () => {
    const textPayload = { kind: 'text' as const, text: 'https://example.org/item' }
    useIncomingShareStore.getState().offer(textPayload)
    expect(useIncomingShareStore.getState().pendingPick).toEqual(textPayload)

    useIncomingShareStore.getState().dispatchToChat('pk1', textPayload)
    expect(useIncomingShareStore.getState().pendingPick).toBeNull()
    expect(useIncomingShareStore.getState().consumeForChat('pk2')).toBeNull()
    expect(useIncomingShareStore.getState().consumeForChat('pk1')).toEqual(textPayload)
    expect(useIncomingShareStore.getState().consumeForChat('pk1')).toBeNull()

    useIncomingShareStore.getState().dispatchToGroup('grp1', textPayload)
    expect(useIncomingShareStore.getState().consumeForGroup('grp2')).toBeNull()
    expect(useIncomingShareStore.getState().consumeForGroup('grp1')).toEqual(textPayload)
    expect(useIncomingShareStore.getState().consumeForGroup('grp1')).toBeNull()

    const file = new File(['data'], 'report.pdf', { type: 'application/pdf' })
    useIncomingShareStore.getState().dispatchToDrive([])
    expect(useIncomingShareStore.getState().consumeForDrive()).toBeNull()
    useIncomingShareStore.getState().dispatchToDrive([file])
    expect(useIncomingShareStore.getState().consumeForDrive()).toEqual([file])
    expect(useIncomingShareStore.getState().consumeForDrive()).toBeNull()

    useIncomingShareStore.getState().offer({ kind: 'text', text: SAMPLE_NPUB })
    expect(useIncomingShareStore.getState().pendingPick).toBeNull()
    expect(useIncomingShareStore.getState().consumeContactInput()).toBe(SAMPLE_NPUB)
    expect(useIncomingShareStore.getState().consumeContactInput()).toBeNull()
  })
})
