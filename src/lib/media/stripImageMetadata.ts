// Pure, dependency-free lossless metadata strippers for JPEG, PNG and WebP.
// Removes EXIF/GPS/XMP/comment/text metadata segments/chunks before E2EE upload
// while keeping image pixels, color profiles (ICC/Adobe CMYK) and structure intact.

const ASCII_EXIF = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] // "Exif\0\0"
const ASCII_ICC = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00] // "ICC_PROFILE\0"
const ASCII_ADOBE = [0x41, 0x64, 0x6f, 0x62, 0x65] // "Adobe"
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const PNG_DROPPED_CHUNKS = new Set([
  'eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME', 'dSIG', 'pCAL', 'sCAL',
])

function matchesBytes(bytes: Uint8Array, offset: number, expected: number[]): boolean {
  if (offset < 0 || offset + expected.length > bytes.length) return false
  for (let i = 0; i < expected.length; i++) {
    if (bytes[offset + i] !== expected[i]) return false
  }
  return true
}

function readU16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1]
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  )
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] +
    (bytes[offset + 1] << 8) +
    (bytes[offset + 2] << 16) +
    ((bytes[offset + 3] << 24) >>> 0)
  )
}

function writeU32LE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
  bytes[offset + 2] = (value >>> 16) & 0xff
  bytes[offset + 3] = (value >>> 24) & 0xff
}

function asciiFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  )
}

function concatSlices(slices: Uint8Array[]): Uint8Array {
  let total = 0
  for (const s of slices) total += s.byteLength
  const out = new Uint8Array(total)
  let pos = 0
  for (const s of slices) {
    out.set(s, pos)
    pos += s.byteLength
  }
  return out
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8
}

function isPng(bytes: Uint8Array): boolean {
  return matchesBytes(bytes, 0, PNG_SIGNATURE)
}

function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    asciiFourCC(bytes, 0) === 'RIFF' &&
    asciiFourCC(bytes, 8) === 'WEBP'
  )
}

/**
 * Reads EXIF Orientation tag (0x0112) from a JPEG APP1 segment.
 * Returns a value in 1..8, or 1 if absent/malformed/not a JPEG.
 */
export function readJpegExifOrientation(bytes: Uint8Array): number {
  if (!isJpeg(bytes)) return 1
  let pos = 2
  while (pos + 1 < bytes.length) {
    if (bytes[pos] !== 0xff) return 1
    while (pos < bytes.length && bytes[pos] === 0xff) pos++
    if (pos >= bytes.length) return 1
    const marker = bytes[pos++]
    if (marker === 0x00) return 1
    if (marker === 0xda || marker === 0xd9) return 1 // SOS or EOI
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue // standalone
    if (pos + 2 > bytes.length) return 1
    const segLen = readU16BE(bytes, pos)
    if (segLen < 2 || pos + segLen > bytes.length) return 1
    const payloadStart = pos + 2
    const payloadEnd = pos + segLen
    if (marker === 0xe1 && matchesBytes(bytes, payloadStart, ASCII_EXIF)) {
      const tiff = payloadStart + 6
      if (tiff + 8 <= payloadEnd) {
        const b0 = bytes[tiff]
        const b1 = bytes[tiff + 1]
        const littleEndian = b0 === 0x49 && b1 === 0x49 // "II"
        const bigEndian = b0 === 0x4d && b1 === 0x4d // "MM"
        if (littleEndian || bigEndian) {
          const u16 = littleEndian ? readU16LE : readU16BE
          const u32 = littleEndian ? readU32LE : readU32BE
          if (u16(bytes, tiff + 2) === 42) {
            const ifdOffset = u32(bytes, tiff + 4)
            const ifdStart = tiff + ifdOffset
            if (ifdStart + 2 <= payloadEnd) {
              const count = u16(bytes, ifdStart)
              for (let i = 0; i < count; i++) {
                const entry = ifdStart + 2 + i * 12
                if (entry + 12 > payloadEnd) break
                const tag = u16(bytes, entry)
                if (tag === 0x0112) {
                  const type = u16(bytes, entry + 2)
                  if (type === 3) {
                    const value = u16(bytes, entry + 8)
                    if (value >= 1 && value <= 8) return value
                  }
                  return 1
                }
              }
            }
          }
        }
      }
    }
    pos = payloadEnd
  }
  return 1
}

/**
 * Strips EXIF/GPS/XMP/COM and non-essential APP segments from a JPEG while
 * preserving SOI, APP0 (JFIF), ICC_PROFILE (APP2), Adobe color transform (APP14),
 * quantization/Huffman/frame tables and scan data up through EOI (0xFFD9).
 * Any trailing bytes after EOI (Motion Photo, UltraHDR, MPF, appended XMP) are stripped.
 * Handles both baseline and progressive (multi-SOS) JPEGs.
 * Returns null if the input is not a valid JPEG, is truncated, or lacks EOI.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array | null {
  if (!isJpeg(bytes)) return null
  const keep: Uint8Array[] = [bytes.subarray(0, 2)]
  let pos = 2
  let sawEoi = false
  while (pos < bytes.length) {
    const markerStart = pos
    if (bytes[pos] !== 0xff) return null
    while (pos < bytes.length && bytes[pos] === 0xff) pos++
    if (pos >= bytes.length) return null
    const marker = bytes[pos++]
    if (marker === 0x00) return null

    if (marker === 0xda) {
      // SOS: parse header then walk entropy-coded scan until the next real marker.
      if (pos + 2 > bytes.length) return null
      const segLen = readU16BE(bytes, pos)
      if (segLen < 2 || pos + segLen > bytes.length) return null
      let scanPos = pos + segLen
      let hitNextMarker = false
      while (scanPos < bytes.length) {
        if (bytes[scanPos] !== 0xff) {
          scanPos++
          continue
        }
        const ffStart = scanPos
        let next = scanPos
        while (next < bytes.length && bytes[next] === 0xff) next++
        if (next >= bytes.length) return null
        const nextMarker = bytes[next]
        if (nextMarker === 0x00 || (nextMarker >= 0xd0 && nextMarker <= 0xd7)) {
          // Byte-stuffed 0xFF or RST0..RST7 restart marker: stays inside scan data.
          scanPos = next + 1
          continue
        }
        keep.push(bytes.subarray(markerStart, ffStart))
        if (nextMarker === 0xd9) {
          // EOI: write marker and discard any trailing payload after it.
          keep.push(new Uint8Array([0xff, 0xd9]))
          sawEoi = true
          hitNextMarker = true
          break
        }
        // Progressive JPEG: intermediate DHT/DQT/DRI/SOS/COM/APPn before next scan.
        pos = next - 1
        hitNextMarker = true
        break
      }
      if (!hitNextMarker) return null
      if (sawEoi) break
      continue
    }
    if (marker === 0xd9) {
      // EOI
      keep.push(new Uint8Array([0xff, 0xd9]))
      sawEoi = true
      break
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      keep.push(bytes.subarray(markerStart, pos))
      continue
    }

    if (pos + 2 > bytes.length) return null
    const segLen = readU16BE(bytes, pos)
    if (segLen < 2 || pos + segLen > bytes.length) return null
    const payloadStart = pos + 2
    const segEnd = pos + segLen

    let drop = false
    if (marker === 0xfe || marker === 0xe1) {
      // COM or APP1 (EXIF, GPS, XMP)
      drop = true
    } else if (marker === 0xe2) {
      // Keep APP2 only for ICC_PROFILE color management.
      drop = !matchesBytes(bytes, payloadStart, ASCII_ICC)
    } else if (marker >= 0xe3 && marker <= 0xef) {
      // Keep APP14 only for Adobe color transform (needed for CMYK/YCCK).
      const isAdobe14 = marker === 0xee && segLen === 14 && matchesBytes(bytes, payloadStart, ASCII_ADOBE)
      drop = !isAdobe14
    }

    if (!drop) {
      keep.push(bytes.subarray(markerStart, segEnd))
    }
    pos = segEnd
  }
  return sawEoi ? concatSlices(keep) : null
}

/**
 * Strips metadata chunks (eXIf, tEXt, iTXt, zTXt, tIME, dSIG, pCAL, sCAL) from a
 * PNG file while keeping image, color, transparency and animation chunks intact.
 * Returns null if the input is malformed or missing IEND.
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array | null {
  if (!isPng(bytes)) return null
  const keep: Uint8Array[] = [bytes.subarray(0, 8)]
  let pos = 8
  while (pos + 12 <= bytes.length) {
    const dataLen = readU32BE(bytes, pos)
    const chunkEnd = pos + 12 + dataLen
    if (chunkEnd > bytes.length) return null
    const type = asciiFourCC(bytes, pos + 4)
    if (!PNG_DROPPED_CHUNKS.has(type)) {
      keep.push(bytes.subarray(pos, chunkEnd))
    }
    pos = chunkEnd
    if (type === 'IEND') {
      return concatSlices(keep)
    }
  }
  return null
}

/**
 * Strips EXIF and XMP chunks from a WebP RIFF container, clearing the EXIF/XMP
 * flags in VP8X when present and updating the RIFF container length.
 * Returns null if the input is malformed or truncated.
 */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array | null {
  if (!isWebp(bytes)) return null
  const chunks: Uint8Array[] = []
  let pos = 12
  while (pos + 8 <= bytes.length) {
    const fourCC = asciiFourCC(bytes, pos)
    const payloadSize = readU32LE(bytes, pos + 4)
    const paddedSize = payloadSize + (payloadSize & 1)
    const chunkEnd = pos + 8 + paddedSize
    if (chunkEnd > bytes.length) return null

    if (fourCC === 'EXIF' || fourCC === 'XMP ') {
      pos = chunkEnd
      continue
    }

    if (fourCC === 'VP8X' && payloadSize >= 10) {
      const copy = bytes.slice(pos, chunkEnd)
      // Clear EXIF (0x08) and XMP (0x04) feature bits.
      copy[8] = copy[8] & ~0x0c
      chunks.push(copy)
    } else {
      chunks.push(bytes.subarray(pos, chunkEnd))
    }
    pos = chunkEnd
  }

  let bodyLen = 4 // "WEBP"
  for (const c of chunks) bodyLen += c.byteLength
  const out = new Uint8Array(8 + bodyLen)
  out.set(bytes.subarray(0, 4), 0) // "RIFF"
  writeU32LE(out, 4, bodyLen)
  out.set(bytes.subarray(8, 12), 8) // "WEBP"
  let outPos = 12
  for (const c of chunks) {
    out.set(c, outPos)
    outPos += c.byteLength
  }
  return out
}

/**
 * Dispatches lossless metadata stripping by magic bytes first, then MIME type.
 * Returns null when the format is unsupported or malformed.
 */
export function stripImageMetadataBytes(bytes: Uint8Array, mimeType: string): Uint8Array | null {
  if (isJpeg(bytes)) return stripJpegMetadata(bytes)
  if (isPng(bytes)) return stripPngMetadata(bytes)
  if (isWebp(bytes)) return stripWebpMetadata(bytes)

  const norm = mimeType.trim().toLowerCase().split(';')[0]
  if (norm === 'image/jpeg' || norm === 'image/jpg') return stripJpegMetadata(bytes)
  if (norm === 'image/png') return stripPngMetadata(bytes)
  if (norm === 'image/webp') return stripWebpMetadata(bytes)
  return null
}
