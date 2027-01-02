import {
  readJpegExifOrientation,
  stripImageMetadataBytes,
} from './stripImageMetadata'

export const DEFAULT_IMAGE_MAX_DIM = 1920
export const DEFAULT_IMAGE_QUALITY = 0.82

const SKIPPED_IMAGE_MIMES = new Set(['image/gif', 'image/svg+xml'])

export function shouldCompressImage(mimeType: string, enabled: boolean): boolean {
  if (!enabled) return false
  const norm = mimeType.trim().toLowerCase()
  if (!norm.startsWith('image/')) return false
  return !SKIPPED_IMAGE_MIMES.has(norm)
}

export function canStripImageMetadata(mimeType: string): boolean {
  return shouldCompressImage(mimeType, true)
}

export function computeTargetDimensions(
  width: number,
  height: number,
  maxDim = DEFAULT_IMAGE_MAX_DIM,
): { width: number; height: number; resized: boolean } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || maxDim <= 0) {
    return { width: Math.max(0, Math.floor(width || 0)), height: Math.max(0, Math.floor(height || 0)), resized: false }
  }
  const longest = Math.max(width, height)
  if (longest <= maxDim) {
    return { width: Math.round(width), height: Math.round(height), resized: false }
  }
  const scale = maxDim / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  }
}

export function replaceFileExtensionWithJpg(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return 'photo.jpg'
  if (/\.[a-z0-9]{1,8}$/i.test(trimmed)) {
    return trimmed.replace(/\.[a-z0-9]{1,8}$/i, '.jpg')
  }
  return `${trimmed}.jpg`
}

async function reencodeViaCanvas(
  file: File,
  maxDim: number,
  quality: number,
): Promise<Blob | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
    const target = computeTargetDimensions(bitmap.width, bitmap.height, maxDim)
    if (target.width <= 0 || target.height <= 0) return null

    const canvas = document.createElement('canvas')
    canvas.width = target.width
    canvas.height = target.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    // White backdrop avoids black background when converting transparent PNG/WebP to JPEG
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, target.width, target.height)
    ctx.drawImage(bitmap, 0, 0, target.width, target.height)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
    )
    if (!blob || blob.size <= 0) return null
    return blob
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}

export class ImageMetadataStripError extends Error {
  constructor(message = 'Unable to strip image metadata') {
    super(message)
    this.name = 'ImageMetadataStripError'
  }
}

export interface PrepareImageOptions {
  compress?: boolean
  stripMetadata?: boolean
  maxDim?: number
  quality?: number
  /** Allow returning the original unstripped file when stripping fails (explicit user opt-in only). */
  allowUnstrippedFallback?: boolean
}

/**
 * Prepares a raster image before E2EE upload:
 * - Default: `compress = true` (max 1920 px JPEG) and `stripMetadata = true` (EXIF/GPS removed).
 * - If `compress = true` does not shrink the file (or canvas is unavailable), strips EXIF/GPS
 *   losslessly instead of falling back to the raw original with metadata intact.
 * - If `compress = false` and `stripMetadata = true`, strips EXIF/GPS losslessly (or bakes
 *   non-normal EXIF orientation via full-resolution re-encode).
 * - Fail-closed: throws [ImageMetadataStripError] when `stripMetadata = true` and metadata
 *   cannot be stripped (unless `allowUnstrippedFallback = true`).
 * - If both are `false`, returns the exact original file untouched.
 */
export async function prepareImageForUpload(
  file: File,
  opts?: PrepareImageOptions,
): Promise<File> {
  const compress = opts?.compress ?? true
  const stripMetadata = opts?.stripMetadata ?? true
  const allowUnstrippedFallback = opts?.allowUnstrippedFallback ?? false
  if (!compress && !stripMetadata) return file
  const normMime = file.type.trim().toLowerCase()
  if (normMime === 'image/svg+xml' && stripMetadata && !allowUnstrippedFallback) {
    throw new ImageMetadataStripError('SVG metadata cannot be stripped safely')
  }
  if (!shouldCompressImage(file.type, true)) return file

  const maxDim = opts?.maxDim ?? DEFAULT_IMAGE_MAX_DIM
  const quality = opts?.quality ?? DEFAULT_IMAGE_QUALITY
  const rawBytes = new Uint8Array(await file.arrayBuffer())
  const jpegOrientation = readJpegExifOrientation(rawBytes)

  if (compress) {
    const reencoded = await reencodeViaCanvas(file, maxDim, quality)
    if (reencoded && reencoded.size < file.size) {
      return new File([reencoded], replaceFileExtensionWithJpg(file.name), {
        type: 'image/jpeg',
        lastModified: Date.now(),
      })
    }
    if (jpegOrientation === 1) {
      const stripped = stripImageMetadataBytes(rawBytes, file.type)
      if (stripped) {
        return new File([stripped as BlobPart], file.name, {
          type: file.type,
          lastModified: Date.now(),
        })
      }
    }
    if (reencoded) {
      return new File([reencoded], replaceFileExtensionWithJpg(file.name), {
        type: 'image/jpeg',
        lastModified: Date.now(),
      })
    }
    const stripped = stripImageMetadataBytes(rawBytes, file.type)
    if (stripped) {
      return new File([stripped as BlobPart], file.name, {
        type: file.type,
        lastModified: Date.now(),
      })
    }
    if (stripMetadata && !allowUnstrippedFallback) {
      throw new ImageMetadataStripError()
    }
    return file
  }

  // compress === false && stripMetadata === true
  if (jpegOrientation !== 1) {
    const reencoded = await reencodeViaCanvas(file, Number.POSITIVE_INFINITY, 0.95)
    if (reencoded) {
      return new File([reencoded], replaceFileExtensionWithJpg(file.name), {
        type: 'image/jpeg',
        lastModified: Date.now(),
      })
    }
  }
  const stripped = stripImageMetadataBytes(rawBytes, file.type)
  if (stripped) {
    return new File([stripped as BlobPart], file.name, {
      type: file.type,
      lastModified: Date.now(),
    })
  }
  const fallbackReencoded = await reencodeViaCanvas(file, Number.POSITIVE_INFINITY, 0.95)
  if (fallbackReencoded) {
    return new File([fallbackReencoded], replaceFileExtensionWithJpg(file.name), {
      type: 'image/jpeg',
      lastModified: Date.now(),
    })
  }
  if (stripMetadata && !allowUnstrippedFallback) {
    throw new ImageMetadataStripError()
  }
  return file
}

/**
 * Optional client-side image compression before E2EE upload:
 * always strips EXIF/GPS metadata even when re-encoding would not shrink the file.
 */
export async function compressImageFile(
  file: File,
  opts?: { maxDim?: number; quality?: number },
): Promise<File> {
  return prepareImageForUpload(file, {
    compress: true,
    stripMetadata: true,
    maxDim: opts?.maxDim,
    quality: opts?.quality,
  })
}
