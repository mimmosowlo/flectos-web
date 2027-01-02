import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  shouldCompressImage,
  canStripImageMetadata,
  computeTargetDimensions,
  replaceFileExtensionWithJpg,
  prepareImageForUpload,
} from '../compressImage'
import {
  readJpegExifOrientation,
  stripJpegMetadata,
  stripPngMetadata,
  stripWebpMetadata,
} from '../stripImageMetadata'
import { useSettingsStore } from '../../../store/settingsStore'

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0)
  const out = new Uint8Array(total)
  let pos = 0
  for (const p of parts) {
    out.set(p, pos)
    pos += p.length
  }
  return out
}

function u16be(v: number): number[] {
  return [(v >>> 8) & 0xff, v & 0xff]
}

function u32be(v: number): number[] {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
}

function u32le(v: number): number[] {
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]
}

function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  const len = payload.length + 2
  return concat(new Uint8Array([0xff, marker, ...u16be(len)]), payload)
}

function ascii(s: string): Uint8Array {
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

function buildExifApp1(orientation: number, littleEndian: boolean, markerText = 'GPS_LAT_41_90'): Uint8Array {
  const u16 = (v: number) => (littleEndian ? [v & 0xff, (v >>> 8) & 0xff] : u16be(v))
  const u32 = (v: number) => (littleEndian ? u32le(v) : u32be(v))
  const tiff = new Uint8Array([
    ...(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(42),
    ...u32(8), // IFD0 offset
    ...u16(1), // 1 entry
    ...u16(0x0112), // Orientation
    ...u16(3), // SHORT
    ...u32(1), // count
    ...u16(orientation),
    0x00, 0x00,
    ...u32(0), // next IFD
  ])
  return jpegSegment(0xe1, concat(new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]), tiff, ascii(markerText)))
}

function buildTestJpeg(orientation = 1, littleEndian = true): Uint8Array {
  const soi = new Uint8Array([0xff, 0xd8])
  const app0 = jpegSegment(0xe0, concat(ascii('JFIF\0'), new Uint8Array([1, 2, 0, 0, 1, 0, 1, 0, 0])))
  const app1Exif = buildExifApp1(orientation, littleEndian, 'GPS_SECRET_COORD')
  const app1Xmp = jpegSegment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<xmp>SECRET_XMP</xmp>'))
  const app2Icc = jpegSegment(0xe2, concat(ascii('ICC_PROFILE\0'), new Uint8Array([1, 1, 0x42])))
  const app13 = jpegSegment(0xed, ascii('Photoshop 3.0 SECRET_IPTC'))
  const com = jpegSegment(0xfe, ascii('SECRET_COMMENT'))
  const sof0 = jpegSegment(0xc0, new Uint8Array([8, 0, 1, 0, 1, 1, 1, 0x11, 0]))
  const sos = new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0xff, 0xd9])
  return concat(soi, app0, app1Exif, app1Xmp, app2Icc, app13, com, sof0, sos)
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  return concat(new Uint8Array(u32be(data.length)), ascii(type), data, new Uint8Array([0, 0, 0, 0]))
}

function buildTestPng(): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = pngChunk('IHDR', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]))
  const exif = pngChunk('eXIf', ascii('GPS_PNG_EXIF'))
  const text = pngChunk('tEXt', ascii('Author\0SECRET_AUTHOR'))
  const itxt = pngChunk('iTXt', ascii('XML:com.adobe.xmp\0\0\0\0\0SECRET_ITXT'))
  const ztxt = pngChunk('zTXt', ascii('Comment\0\0SECRET_ZTXT'))
  const time = pngChunk('tIME', new Uint8Array([0x07, 0xea, 12, 21, 13, 0, 0]))
  const idat = pngChunk('IDAT', new Uint8Array([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]))
  const iend = pngChunk('IEND', new Uint8Array(0))
  return concat(sig, ihdr, exif, text, itxt, ztxt, time, idat, iend)
}

function webpChunk(fourCC: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length % 2 === 1 ? new Uint8Array([0]) : new Uint8Array(0)
  return concat(ascii(fourCC), new Uint8Array(u32le(payload.length)), payload, pad)
}

function buildTestWebp(): Uint8Array {
  const vp8xPayload = new Uint8Array([0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]) // EXIF (0x08) | XMP (0x04)
  const vp8x = webpChunk('VP8X', vp8xPayload)
  const vp8 = webpChunk('VP8 ', new Uint8Array([1, 2, 3, 4]))
  const exif = webpChunk('EXIF', ascii('GPS_WEBP_EXIF'))
  const xmp = webpChunk('XMP ', ascii('<xmp>WEBP_XMP</xmp>'))
  const body = concat(ascii('WEBP'), vp8x, vp8, exif, xmp)
  return concat(ascii('RIFF'), new Uint8Array(u32le(body.length)), body)
}

function containsAscii(bytes: Uint8Array, needle: string): boolean {
  const text = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
  return text.includes(needle)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('compressImage helpers', () => {
  it('defaults compressPhotos to true in settingsStore', () => {
    expect(useSettingsStore.getState().compressPhotos).toBe(true)
  })

  it('respects opt-in flag and skips animated/vector/non-image formats', () => {
    expect(shouldCompressImage('image/jpeg', false)).toBe(false)
    expect(shouldCompressImage('image/jpeg', true)).toBe(true)
    expect(shouldCompressImage('IMAGE/PNG', true)).toBe(true)
    expect(shouldCompressImage('image/webp', true)).toBe(true)
    expect(shouldCompressImage('image/heic', true)).toBe(true)
    expect(shouldCompressImage('image/gif', true)).toBe(false)
    expect(shouldCompressImage('image/svg+xml', true)).toBe(false)
    expect(shouldCompressImage('video/mp4', true)).toBe(false)
    expect(shouldCompressImage('application/pdf', true)).toBe(false)

    expect(canStripImageMetadata('image/jpeg')).toBe(true)
    expect(canStripImageMetadata('image/png')).toBe(true)
    expect(canStripImageMetadata('image/webp')).toBe(true)
    expect(canStripImageMetadata('image/gif')).toBe(false)
    expect(canStripImageMetadata('image/svg+xml')).toBe(false)
  })

  it('scales down only when longest edge exceeds maxDim', () => {
    expect(computeTargetDimensions(4000, 3000, 1920)).toEqual({
      width: 1920,
      height: 1440,
      resized: true,
    })
    expect(computeTargetDimensions(3000, 4000, 1920)).toEqual({
      width: 1440,
      height: 1920,
      resized: true,
    })
    expect(computeTargetDimensions(1200, 900, 1920)).toEqual({
      width: 1200,
      height: 900,
      resized: false,
    })
    expect(computeTargetDimensions(1920, 1080, 1920)).toEqual({
      width: 1920,
      height: 1080,
      resized: false,
    })
  })

  it('normalizes output filename extension to .jpg', () => {
    expect(replaceFileExtensionWithJpg('IMG_001.HEIC')).toBe('IMG_001.jpg')
    expect(replaceFileExtensionWithJpg('shot.png')).toBe('shot.jpg')
    expect(replaceFileExtensionWithJpg('noext')).toBe('noext.jpg')
    expect(replaceFileExtensionWithJpg('')).toBe('photo.jpg')
  })
})

describe('lossless EXIF/GPS metadata stripping', () => {
  it('reads EXIF Orientation in both little-endian and big-endian TIFF headers', () => {
    expect(readJpegExifOrientation(buildTestJpeg(1, true))).toBe(1)
    expect(readJpegExifOrientation(buildTestJpeg(6, true))).toBe(6)
    expect(readJpegExifOrientation(buildTestJpeg(8, false))).toBe(8)
    expect(readJpegExifOrientation(new Uint8Array([0, 1, 2]))).toBe(1)
  })

  it('strips JPEG APP1/EXIF/GPS/XMP/APP13/COM while preserving APP0, ICC_PROFILE and scan data', () => {
    const raw = buildTestJpeg(1, true)
    const stripped = stripJpegMetadata(raw)
    expect(stripped).not.toBeNull()
    expect(stripped!.length).toBeLessThan(raw.length)
    expect(containsAscii(stripped!, 'JFIF')).toBe(true)
    expect(containsAscii(stripped!, 'ICC_PROFILE')).toBe(true)
    expect(containsAscii(stripped!, 'GPS_SECRET_COORD')).toBe(false)
    expect(containsAscii(stripped!, 'SECRET_XMP')).toBe(false)
    expect(containsAscii(stripped!, 'SECRET_IPTC')).toBe(false)
    expect(containsAscii(stripped!, 'SECRET_COMMENT')).toBe(false)
    expect(stripped![stripped!.length - 2]).toBe(0xff)
    expect(stripped![stripped!.length - 1]).toBe(0xd9)
  })

  it('strips trailing bytes after JPEG EOI while preserving stuffed bytes, RST markers and progressive scans', () => {
    const soi = new Uint8Array([0xff, 0xd8])
    const app0 = jpegSegment(0xe0, concat(ascii('JFIF\0'), new Uint8Array([1, 2, 0, 0, 1, 0, 1, 0, 0])))
    const sof2 = jpegSegment(0xc2, new Uint8Array([8, 0, 1, 0, 1, 1, 1, 0x11, 0]))
    const sos1 = new Uint8Array([
      0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00,
      0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, // stuffed 0xFF and RST0 inside scan
    ])
    const midCom = jpegSegment(0xfe, ascii('MID_SCAN_SECRET_COMMENT'))
    const sos2 = new Uint8Array([
      0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x01, 0x3f, 0x00,
      0x78, 0x9a, 0xff, 0xd9,
    ])
    const trailer = ascii('MOTION_PHOTO_GPS_TRAILER')
    const raw = concat(soi, app0, sof2, sos1, midCom, sos2, trailer)

    const stripped = stripJpegMetadata(raw)
    expect(stripped).not.toBeNull()
    expect(containsAscii(stripped!, 'MOTION_PHOTO_GPS_TRAILER')).toBe(false)
    expect(containsAscii(stripped!, 'MID_SCAN_SECRET_COMMENT')).toBe(false)
    expect(containsAscii(stripped!, 'JFIF')).toBe(true)
    expect(stripped!.slice(-2)).toEqual(new Uint8Array([0xff, 0xd9]))
    // Stuffed 0xFF 0x00 and RST0 0xFF 0xD0 remain intact
    expect(stripped!).toEqual(concat(soi, app0, sof2, sos1, sos2))
  })

  it('returns null for a JPEG missing EOI', () => {
    const soi = new Uint8Array([0xff, 0xd8])
    const sof0 = jpegSegment(0xc0, new Uint8Array([8, 0, 1, 0, 1, 1, 1, 0x11, 0]))
    const truncatedSos = new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34])
    expect(stripJpegMetadata(concat(soi, sof0, truncatedSos))).toBeNull()
  })

  it('strips PNG metadata chunks while preserving IHDR, IDAT and IEND', () => {
    const raw = buildTestPng()
    const stripped = stripPngMetadata(raw)
    expect(stripped).not.toBeNull()
    expect(stripped!.length).toBeLessThan(raw.length)
    expect(containsAscii(stripped!, 'IHDR')).toBe(true)
    expect(containsAscii(stripped!, 'IDAT')).toBe(true)
    expect(containsAscii(stripped!, 'IEND')).toBe(true)
    expect(containsAscii(stripped!, 'GPS_PNG_EXIF')).toBe(false)
    expect(containsAscii(stripped!, 'SECRET_AUTHOR')).toBe(false)
    expect(containsAscii(stripped!, 'SECRET_ITXT')).toBe(false)
    expect(containsAscii(stripped!, 'SECRET_ZTXT')).toBe(false)
    expect(containsAscii(stripped!, 'tIME')).toBe(false)
  })

  it('strips WebP EXIF and XMP chunks, clears VP8X flags and updates RIFF size', () => {
    const raw = buildTestWebp()
    const stripped = stripWebpMetadata(raw)
    expect(stripped).not.toBeNull()
    expect(stripped!.length).toBeLessThan(raw.length)
    expect(containsAscii(stripped!, 'VP8X')).toBe(true)
    expect(containsAscii(stripped!, 'VP8 ')).toBe(true)
    expect(containsAscii(stripped!, 'GPS_WEBP_EXIF')).toBe(false)
    expect(containsAscii(stripped!, 'WEBP_XMP')).toBe(false)
    // VP8X flags byte is at offset 12 (RIFF header) + 8 (chunk header) = 20
    expect(stripped![20] & 0x0c).toBe(0)
    const riffSize =
      stripped![4] +
      (stripped![5] << 8) +
      (stripped![6] << 16) +
      ((stripped![7] << 24) >>> 0)
    expect(riffSize).toBe(stripped!.length - 8)
  })

  it('never leaks EXIF/GPS in prepareImageForUpload even when compression is unavailable or skipped, and preserves intact originals on opt-out', async () => {
    const rawJpeg = buildTestJpeg(1, true)
    const file = new File([rawJpeg as BlobPart], 'photo.jpg', { type: 'image/jpeg' })

    // Regression: compress:true without canvas/re-encode shrinking MUST still strip EXIF/GPS.
    const compressedFallback = await prepareImageForUpload(file, { compress: true, stripMetadata: true })
    const fallbackBytes = new Uint8Array(await compressedFallback.arrayBuffer())
    expect(containsAscii(fallbackBytes, 'GPS_SECRET_COORD')).toBe(false)
    expect(containsAscii(fallbackBytes, 'SECRET_XMP')).toBe(false)
    expect(fallbackBytes.length).toBeLessThan(rawJpeg.length)

    // Full-resolution lossless metadata removal
    const lossless = await prepareImageForUpload(file, { compress: false, stripMetadata: true })
    const losslessBytes = new Uint8Array(await lossless.arrayBuffer())
    expect(lossless.type).toBe('image/jpeg')
    expect(lossless.name).toBe('photo.jpg')
    expect(containsAscii(losslessBytes, 'GPS_SECRET_COORD')).toBe(false)
    expect(containsAscii(losslessBytes, 'ICC_PROFILE')).toBe(true)

    // Explicit opt-out keeps the exact original bytes untouched
    const intact = await prepareImageForUpload(file, { compress: false, stripMetadata: false })
    const intactBytes = new Uint8Array(await intact.arrayBuffer())
    expect(intactBytes).toEqual(rawJpeg)
    expect(containsAscii(intactBytes, 'GPS_SECRET_COORD')).toBe(true)
  })

  it('fails closed in prepareImageForUpload when metadata cannot be stripped (corrupt JPEG or SVG)', async () => {
    const corruptJpeg = new File([new Uint8Array([0xde, 0xad, 0xbe, 0xef])], 'bad.jpg', { type: 'image/jpeg' })
    await expect(prepareImageForUpload(corruptJpeg, { compress: false, stripMetadata: true })).rejects.toThrow()
    await expect(prepareImageForUpload(corruptJpeg, { compress: true, stripMetadata: true })).rejects.toThrow()

    // Explicit opt-in fallback returns original file untouched
    const allowed = await prepareImageForUpload(corruptJpeg, {
      compress: false,
      stripMetadata: true,
      allowUnstrippedFallback: true,
    })
    expect(allowed).toBe(corruptJpeg)

    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'icon.svg', { type: 'image/svg+xml' })
    await expect(prepareImageForUpload(svg, { compress: false, stripMetadata: true })).rejects.toThrow()
  })
})
