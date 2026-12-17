export const DEFAULT_IMAGE_MAX_DIM = 1920
export const DEFAULT_IMAGE_QUALITY = 0.82

const SKIPPED_IMAGE_MIMES = new Set(['image/gif', 'image/svg+xml'])

export function shouldCompressImage(mimeType: string, enabled: boolean): boolean {
  if (!enabled) return false
  const norm = mimeType.trim().toLowerCase()
  if (!norm.startsWith('image/')) return false
  return !SKIPPED_IMAGE_MIMES.has(norm)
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

/**
 * Optional client-side image compression before E2EE upload:
 * - Resizes longest edge to `maxDim` (default 1920px), preserving aspect ratio
 * - Re-encodes as JPEG at `quality` (default 0.82), stripping EXIF metadata
 * - Skips GIF/SVG and returns the original file untouched if compression fails
 *   or does not reduce file size.
 */
export async function compressImageFile(
  file: File,
  opts?: { maxDim?: number; quality?: number },
): Promise<File> {
  if (!shouldCompressImage(file.type, true)) return file
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file

  const maxDim = opts?.maxDim ?? DEFAULT_IMAGE_MAX_DIM
  const quality = opts?.quality ?? DEFAULT_IMAGE_QUALITY

  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
    const target = computeTargetDimensions(bitmap.width, bitmap.height, maxDim)
    if (target.width <= 0 || target.height <= 0) return file

    const canvas = document.createElement('canvas')
    canvas.width = target.width
    canvas.height = target.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file

    // White backdrop avoids black background when converting transparent PNG/WebP to JPEG
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, target.width, target.height)
    ctx.drawImage(bitmap, 0, 0, target.width, target.height)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
    )
    if (!blob || blob.size <= 0 || blob.size >= file.size) {
      return file
    }

    return new File([blob], replaceFileExtensionWithJpg(file.name), {
      type: 'image/jpeg',
      lastModified: Date.now(),
    })
  } catch {
    return file
  } finally {
    bitmap?.close()
  }
}
