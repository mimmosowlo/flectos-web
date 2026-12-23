import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hexToBytes } from '@noble/hashes/utils.js'
import { useLocaleStore } from '../../../store/localeStore'
import {
  AttachmentTooLargeError,
  MAX_ATTACHMENT_BYTES,
  MAX_MEDIA_BYTES,
  classifyMediaType,
  decryptMediaForDisplay,
  decryptMediaToBlob,
  encryptFileForUpload,
  extensionBadgeOf,
  formatAttachmentSize,
  isRiskyAttachmentExtension,
  normalizeAttachmentMime,
  revokeAllDecryptedMedia,
  sanitizeAttachmentName,
} from '../mediaCrypto'
import { fileMetaToTags, tagsToFileMeta } from '../../nostr/nip17'
import { encodeGroupFileContent, parseGroupContent } from '../../nostr/nip17Group'

const _origCreateObjectURL = typeof URL.createObjectURL === 'function' ? URL.createObjectURL.bind(URL) : null
const _origRevokeObjectURL = typeof URL.revokeObjectURL === 'function' ? URL.revokeObjectURL.bind(URL) : null

beforeEach(() => {
  useLocaleStore.setState({ locale: 'en' })
  URL.createObjectURL = ((blob: Blob) =>
    _origCreateObjectURL ? _origCreateObjectURL(blob) : `blob:gen-${blob.size}`) as typeof URL.createObjectURL
  URL.revokeObjectURL = ((url: string) => {
    if (_origRevokeObjectURL) _origRevokeObjectURL(url)
  }) as typeof URL.revokeObjectURL
})

afterEach(() => {
  revokeAllDecryptedMedia()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('normalizeAttachmentMime', () => {
  it('falls back to application/octet-stream for empty, wildcard or malformed MIME types', () => {
    expect(normalizeAttachmentMime(undefined)).toBe('application/octet-stream')
    expect(normalizeAttachmentMime(null)).toBe('application/octet-stream')
    expect(normalizeAttachmentMime('')).toBe('application/octet-stream')
    expect(normalizeAttachmentMime('   ')).toBe('application/octet-stream')
    expect(normalizeAttachmentMime('*/*')).toBe('application/octet-stream')
    expect(normalizeAttachmentMime('not-a-mime')).toBe('application/octet-stream')
    expect(normalizeAttachmentMime('text/html; evil="x"\n')).toBe('text/html')
  })

  it('preserves valid arbitrary MIME types stripped of parameters and lowercased', () => {
    expect(normalizeAttachmentMime('Application/X-7Z-Compressed')).toBe('application/x-7z-compressed')
    expect(
      normalizeAttachmentMime('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    ).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(normalizeAttachmentMime('application/epub+zip; version=3')).toBe('application/epub+zip')
    expect(normalizeAttachmentMime('application/gzip')).toBe('application/gzip')
  })
})

describe('classifyMediaType', () => {
  it('keeps only safe non-active raster/audio/video inline and routes everything else to file download', () => {
    expect(classifyMediaType('image/png')).toBe('image')
    expect(classifyMediaType('image/jpeg')).toBe('image')
    expect(classifyMediaType('image/webp')).toBe('image')
    expect(classifyMediaType('audio/mpeg')).toBe('audio')
    expect(classifyMediaType('audio/ogg')).toBe('audio')
    expect(classifyMediaType('video/mp4')).toBe('video')
    expect(classifyMediaType('video/webm')).toBe('video')

    expect(classifyMediaType('image/svg+xml')).toBe('file')
    expect(classifyMediaType('image/tiff')).toBe('file')
    expect(classifyMediaType('video/x-msvideo')).toBe('file')
    expect(classifyMediaType('audio/midi')).toBe('file')
    expect(classifyMediaType('application/pdf')).toBe('file')
    expect(classifyMediaType('text/plain')).toBe('file')
    expect(classifyMediaType('text/html')).toBe('file')
    expect(classifyMediaType('application/zip')).toBe('file')
    expect(classifyMediaType('application/x-7z-compressed')).toBe('file')
    expect(classifyMediaType('application/octet-stream')).toBe('file')
  })
})

describe('sanitizeAttachmentName', () => {
  it('neutralizes path traversal, controls, BiDi spoofing, dotfiles and reserved Windows names', () => {
    expect(sanitizeAttachmentName('../../etc/passwd')).toBe('passwd')
    expect(sanitizeAttachmentName('C:\\secret\\report.pdf')).toBe('report.pdf')
    expect(sanitizeAttachmentName('evil\u0000name\n.zip')).toBe('evilname.zip')
    expect(sanitizeAttachmentName('invoice\u202efdp.exe')).toBe('invoicefdp.exe')
    expect(sanitizeAttachmentName('.htaccess')).toBe('htaccess')
    expect(sanitizeAttachmentName('...hidden.txt')).toBe('hidden.txt')
    expect(sanitizeAttachmentName('a:b*c?d"e<f>g|h.bin')).toBe('a_b_c_d_e_f_g_h.bin')
    expect(sanitizeAttachmentName('CON.txt')).toBe('_CON.txt')
    expect(sanitizeAttachmentName('nul')).toBe('_nul')
    expect(sanitizeAttachmentName('evil.exe.')).toBe('evil.exe')
    expect(sanitizeAttachmentName('report.pdf...')).toBe('report.pdf')
    expect(sanitizeAttachmentName('CON .txt')).toBe('_CON .txt')
    expect(sanitizeAttachmentName('NUL   .doc')).toBe('_NUL .doc')
    expect(sanitizeAttachmentName('fattura.p\u200Bdf.exe')).toBe('fattura.pdf.exe')
    expect(sanitizeAttachmentName('doc.\uFEFFexe')).toBe('doc.exe')
    expect(sanitizeAttachmentName('soft\u00AD.bat')).toBe('soft.bat')
  })

  it('flags risky extensions and MIME types across spoofed names while allowing benign files', () => {
    const riskyCases: Array<[string, string | null]> = [
      ['invoice.pdf.exe', 'application/pdf'],
      ['setup.msi', null],
      ['dropper.bat', 'text/plain'],
      ['script.cmd', null],
      ['shell.ps1', null],
      ['payload.apk', 'application/octet-stream'],
      ['tool.sh', 'application/octet-stream'],
      ['installer.dmg', null],
      ['disk.iso', null],
      ['page.html', 'text/plain'],
      ['vector.svg', 'image/png'],
      ['macro.docm', 'application/octet-stream'],
      ['sheet.xlsm', null],
      ['evil.exe.', null],
      ['fattura.p\u200Bdf.exe', null],
      ['invoice\u202efdp.exe', null],
      ['innocent.bin', 'application/vnd.android.package-archive'],
      ['innocent.txt', 'text/html'],
      ['innocent.png', 'image/svg+xml'],
      ['innocent.bin', 'application/x-msdownload'],
    ]
    for (const [name, mime] of riskyCases) {
      expect(isRiskyAttachmentExtension(name, mime), `${name} (${mime})`).toBe(true)
    }

    const benignCases: Array<[string, string | null]> = [
      ['report.pdf', 'application/pdf'],
      ['photo.jpg', 'image/jpeg'],
      ['clip.mp4', 'video/mp4'],
      ['voice.ogg', 'audio/ogg'],
      ['notes.txt', 'text/plain'],
      ['archive.zip', 'application/zip'],
      ['backup.7z', 'application/x-7z-compressed'],
      ['document.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      ['blob.bin', 'application/octet-stream'],
    ]
    for (const [name, mime] of benignCases) {
      expect(isRiskyAttachmentExtension(name, mime), `${name} (${mime})`).toBe(false)
    }
  })

  it('truncates long names while keeping the file extension and builds MIME fallbacks', () => {
    const longName = `${'a'.repeat(180)}.archive`
    const sanitized = sanitizeAttachmentName(longName)
    expect(sanitized.length).toBeLessThanOrEqual(120)
    expect(sanitized.endsWith('.archive')).toBe(true)

    expect(sanitizeAttachmentName('', 'application/pdf')).toBe('attachment.pdf')
    expect(sanitizeAttachmentName('   ', 'application/x-7z-compressed')).toBe('attachment.7z')
    expect(sanitizeAttachmentName('...', 'application/unknown-format')).toBe('attachment.bin')
  })

  it('formats sizes and extension badges', () => {
    expect(extensionBadgeOf('notes.tar.gz', 'application/gzip')).toBe('GZ')
    expect(extensionBadgeOf('noext', 'application/pdf')).toBe('PDF')
    expect(extensionBadgeOf('noext', 'application/octet-stream')).toBe('BIN')
    expect(formatAttachmentSize(512)).toBe('512 B')
    expect(formatAttachmentSize(2048)).toBe('2.0 KB')
    expect(formatAttachmentSize(1024 * 1024 * 3)).toBe('3.00 MB')
  })
})

describe('generic attachment encrypt/decrypt & protocol metadata', () => {
  it('rejects files larger than MAX_ATTACHMENT_BYTES without loading plaintext into memory', async () => {
    const fakeLarge = {
      name: 'huge.iso',
      type: 'application/octet-stream',
      size: MAX_ATTACHMENT_BYTES + 1,
      arrayBuffer: vi.fn(),
    } as unknown as File

    await expect(encryptFileForUpload(fakeLarge)).rejects.toBeInstanceOf(AttachmentTooLargeError)
    expect(fakeLarge.arrayBuffer).not.toHaveBeenCalled()
  })

  it('encrypts unknown-MIME files with octet-stream fallback, sanitized metadata and neutral upload blob', async () => {
    const payload = new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04])
    const file = new File([payload], '../../dir/backup\u202e.7z', { type: '' })

    const { encryptedFile, meta } = await encryptFileForUpload(file)
    expect(encryptedFile.name).toBe('file.bin')
    expect(encryptedFile.type).toBe('application/octet-stream')
    expect(meta.fileType).toBe('application/octet-stream')
    expect(meta.fileName).toBe('backup.7z')
    expect(meta.size).toBe(payload.byteLength)

    const ct = await encryptedFile.arrayBuffer()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ct.slice(0), { status: 200 })))

    const blob = await decryptMediaToBlob(
      'https://flectos.com/blossom/generic',
      meta.decryptionKey,
      meta.decryptionNonce,
      meta.hash,
      meta.fileType,
    )
    expect(blob.type).toBe('application/octet-stream')
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(payload)
  })

  it('rejects malformed keys/nonces and oversized responses (Content-Length and streaming)', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    await expect(
      decryptMediaToBlob('https://flectos.com/blossom/bad', 'short', '00'.repeat(12), '', 'application/pdf'),
    ).rejects.toThrow(/invalid/i)
    expect(fetchSpy).not.toHaveBeenCalled()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {
      status: 200,
      headers: { 'content-length': String(MAX_MEDIA_BYTES + 1) },
    })))
    await expect(
      decryptMediaToBlob('https://flectos.com/blossom/big1', '11'.repeat(32), '22'.repeat(12), '', 'application/pdf'),
    ).rejects.toBeInstanceOf(AttachmentTooLargeError)

    let cancelled = false
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > MAX_MEDIA_BYTES + 2 * 1024 * 1024) {
          controller.close()
          return
        }
        sent += chunk.byteLength
        controller.enqueue(chunk)
      },
      cancel() {
        cancelled = true
      },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(stream, { status: 200 })))
    await expect(
      decryptMediaToBlob('https://flectos.com/blossom/big2', '11'.repeat(32), '22'.repeat(12), '', 'application/zip'),
    ).rejects.toBeInstanceOf(AttachmentTooLargeError)
    expect(cancelled).toBe(true)
  })

  it('downgrades disguised SVG markup declared as image/png to octet-stream in decryptMediaForDisplay', async () => {
    const disguised = new File(['  <svg onload="alert(1)"></svg>'], 'fake.png', { type: 'image/png' })
    const { encryptedFile, meta } = await encryptFileForUpload(disguised)
    const ct = await encryptedFile.arrayBuffer()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ct.slice(0), { status: 200 })))

    const displayed = await decryptMediaForDisplay(
      'https://flectos.com/blossom/disguised',
      meta.decryptionKey,
      meta.decryptionNonce,
      meta.hash,
      meta.fileType,
    )
    expect(displayed.safeMime).toBe('application/octet-stream')
    expect(classifyMediaType(displayed.safeMime)).toBe('file')
    expect(displayed.size).toBe(disguised.size)
  })

  it('roundtrips fileName and size in kind:15 tags and group Type B envelopes while staying backwards-compatible', () => {
    const meta = {
      fileType: 'application/x-7z-compressed',
      fileName: '../../evil\u202e.7z',
      encryptionAlgorithm: 'aes-gcm' as const,
      decryptionKey: 'aa'.repeat(32),
      decryptionNonce: 'bb'.repeat(12),
      hash: 'cc'.repeat(32),
      size: 4096,
    }

    const tags = fileMetaToTags(meta)
    const parsedTags = tagsToFileMeta(tags)
    expect(parsedTags).toEqual({
      ...meta,
      fileName: 'evil.7z',
    })

    const legacyTags = tags.filter((tag) => tag[0] !== 'file-name' && tag[0] !== 'file-type')
    const parsedLegacy = tagsToFileMeta(legacyTags)
    expect(parsedLegacy?.fileType).toBe('application/octet-stream')
    expect(parsedLegacy?.fileName).toBeUndefined()

    const whitespaceNameTags = tags.map((tag) => (tag[0] === 'file-name' ? ['file-name', '   '] : tag))
    expect(tagsToFileMeta(whitespaceNameTags)?.fileName).toBeUndefined()

    const encodedGroup = encodeGroupFileContent('https://flectos.com/blossom/x', meta)
    const decodedGroup = parseGroupContent(encodedGroup)
    expect(decodedGroup.file).toEqual({
      ...meta,
      fileName: 'evil.7z',
    })

    const legacyGroup = JSON.stringify({
      __flectosFile: 1,
      url: 'https://flectos.com/blossom/legacy',
      file: {
        fileType: '',
        encryptionAlgorithm: 'aes-gcm',
        decryptionKey: 'aa'.repeat(32),
        decryptionNonce: 'bb'.repeat(12),
        hash: 'cc'.repeat(32),
      },
    })
    const decodedLegacyGroup = parseGroupContent(legacyGroup)
    expect(decodedLegacyGroup.file?.fileType).toBe('application/octet-stream')
    expect(decodedLegacyGroup.file?.fileName).toBeUndefined()
  })

  it('decrypts deterministic cross-client AES-GCM-256 golden vector, handles empty files and rejects tampered hash', async () => {
    const keyHex = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
    const nonceHex = 'a0a1a2a3a4a5a6a7a8a9aaab'
    const ctBytes = hexToBytes(
      '8074194e31a471920117e8a07457a3b219c93764bfd63618fd6d4eeb1ac5012ca4473727a2621fb4327de75011f314620bba',
    )
    const sha256Hex = 'ee15324766c2f86044ed10e46e6b8025d3d5ab0498b5eeabaae93b9135b99f83'

    vi.stubGlobal('fetch', vi.fn(async () => new Response(ctBytes.slice(0), { status: 200 })))
    const goldenBlob = await decryptMediaToBlob(
      'https://flectos.com/blossom/golden',
      keyHex,
      nonceHex,
      sha256Hex,
      'application/octet-stream',
    )
    expect(await goldenBlob.text()).toBe('flectos-cross-client-attachment-v1')

    vi.stubGlobal('fetch', vi.fn(async () => new Response(ctBytes.slice(0), { status: 200 })))
    await expect(
      decryptMediaToBlob(
        'https://flectos.com/blossom/tampered',
        keyHex,
        nonceHex,
        '00'.repeat(32),
        'application/octet-stream',
      ),
    ).rejects.toThrow()

    const emptyFile = new File([], 'empty.bin', { type: 'application/octet-stream' })
    const encryptedEmpty = await encryptFileForUpload(emptyFile)
    expect(encryptedEmpty.meta.size).toBe(0)
    const emptyCt = await encryptedEmpty.encryptedFile.arrayBuffer()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(emptyCt.slice(0), { status: 200 })))
    const decryptedEmpty = await decryptMediaToBlob(
      'https://flectos.com/blossom/empty',
      encryptedEmpty.meta.decryptionKey,
      encryptedEmpty.meta.decryptionNonce,
      encryptedEmpty.meta.hash,
      encryptedEmpty.meta.fileType,
    )
    expect(decryptedEmpty.size).toBe(0)
  })
})
