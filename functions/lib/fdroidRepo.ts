// Helpers and allowlist validation for the personal F-Droid repository hosted
// on Cloudflare R2 (`ANDROID_RELEASES_BUCKET`) under `fdroid/repo/` and
// `fdroid/meta.json`.

export const FDROID_REPO_PREFIX = 'fdroid/repo/'
export const FDROID_META_KEY = 'fdroid/meta.json'

const ROOT_INDEX_FILES = new Set([
  'entry.jar',
  'entry.json',
  'index-v2.json',
  'index-v2.json.asc',
  'index-v1.jar',
  'index-v1.json',
  'index.jar',
  'index.xml',
])

const DIFF_RE = /^diff\/[0-9]{10,16}\.json$/
const APK_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.apk(?:\.(?:asc|idsig))?$/
const ICONS_RE =
  /^icons(?:-(?:120|160|240|320|480|640))?\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:png|jpe?g|webp)$/
const APP_GRAPHIC_RE =
  /^com\.flectos\.app\/[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?(?:\/(?:phoneScreenshots|sevenInchScreenshots|tenInchScreenshots|tvScreenshots|wearScreenshots|featureGraphic|promoGraphic|tvBanner))?\/[a-zA-Z0-9][a-zA-Z0-9._=-]{0,120}\.(?:png|jpe?g|webp)$/
const HEX64_RE = /^[0-9a-fA-F]{64}$/
const VERSION_NAME_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:\.[a-z0-9-]+)?$/
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/

export interface FdroidRepoMeta {
  fingerprint: string
  updatedAt: string
  latestVersionName?: string
  latestVersionCode?: number
}

export interface FdroidRepoInfoResponse extends FdroidRepoMeta {
  repoUrl: string
  httpsAddUrl: string
  fdroidDeepLink: string
  fingerprintFormatted: string
}

/**
 * Normalizes the catch-all `[[path]]` parameter from Cloudflare Pages.
 * Returns `''` for bare `/fdroid/repo` (or `/fdroid/repo/`), a clean relative
 * path otherwise, or `null` if the input contains traversal or invalid syntax.
 */
export function normalizeFdroidRepoPath(param: string | string[] | undefined): string | null {
  if (param === undefined) return ''
  const raw = Array.isArray(param) ? param.join('/') : param
  if (raw === '' || raw === '/') return ''
  if (
    raw.length > 200 ||
    raw.includes('//') ||
    raw.includes('\\') ||
    raw.includes('%') ||
    CONTROL_CHAR_RE.test(raw)
  ) {
    return null
  }
  const segments = raw.split('/')
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..' || seg.startsWith('.')) return null
  }
  return segments.join('/')
}

/** Strict allowlist for files served from `fdroid/repo/`. */
export function isValidFdroidRepoPath(relPath: string): boolean {
  if (
    relPath.length === 0 ||
    relPath.length > 200 ||
    relPath.includes('..') ||
    relPath.includes('\\') ||
    relPath.includes('%') ||
    CONTROL_CHAR_RE.test(relPath)
  ) {
    return false
  }
  return (
    ROOT_INDEX_FILES.has(relPath) ||
    DIFF_RE.test(relPath) ||
    APK_RE.test(relPath) ||
    ICONS_RE.test(relPath) ||
    APP_GRAPHIC_RE.test(relPath)
  )
}

export function isMutableFdroidIndex(relPath: string): boolean {
  return ROOT_INDEX_FILES.has(relPath)
}

export function fdroidContentType(relPath: string): string {
  const lower = relPath.toLowerCase()
  if (lower.endsWith('.asc')) return 'application/pgp-signature'
  if (lower.endsWith('.idsig')) return 'application/octet-stream'
  if (lower.endsWith('.apk')) return 'application/vnd.android.package-archive'
  if (lower.endsWith('.jar')) return 'application/java-archive'
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8'
  if (lower.endsWith('.xml')) return 'application/xml; charset=utf-8'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  return 'application/octet-stream'
}

export function fdroidCacheControl(relPath: string): string {
  if (ROOT_INDEX_FILES.has(relPath)) return 'public, max-age=300, must-revalidate'
  if (APK_RE.test(relPath) || DIFF_RE.test(relPath)) {
    return 'public, max-age=31536000, immutable'
  }
  return 'public, max-age=86400'
}

export function formatFingerprint(hex64: string): string {
  const clean = hex64.replace(/[:\s]/g, '').toUpperCase()
  return clean.match(/.{1,4}/g)?.join(' ') ?? clean
}

export function parseFdroidMeta(raw: string): FdroidRepoMeta | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const m = parsed as Record<string, unknown>
  if (typeof m.fingerprint !== 'string') return null
  const fingerprint = m.fingerprint.replace(/[:\s]/g, '').toUpperCase()
  if (!HEX64_RE.test(fingerprint)) return null
  if (typeof m.updatedAt !== 'string' || Number.isNaN(Date.parse(m.updatedAt))) {
    return null
  }

  let latestVersionName: string | undefined
  if (m.latestVersionName !== undefined) {
    if (typeof m.latestVersionName !== 'string' || !VERSION_NAME_RE.test(m.latestVersionName)) {
      return null
    }
    latestVersionName = m.latestVersionName
  }

  let latestVersionCode: number | undefined
  if (m.latestVersionCode !== undefined) {
    if (
      typeof m.latestVersionCode !== 'number' ||
      !Number.isSafeInteger(m.latestVersionCode) ||
      m.latestVersionCode <= 0
    ) {
      return null
    }
    latestVersionCode = m.latestVersionCode
  }

  return {
    fingerprint,
    updatedAt: m.updatedAt,
    ...(latestVersionName !== undefined ? { latestVersionName } : {}),
    ...(latestVersionCode !== undefined ? { latestVersionCode } : {}),
  }
}

export function buildFdroidInfoResponse(
  meta: FdroidRepoMeta,
  origin: string,
): FdroidRepoInfoResponse {
  const parsed = new URL(origin)
  const base = parsed.origin
  return {
    ...meta,
    repoUrl: `${base}/fdroid/repo`,
    httpsAddUrl: `${base}/fdroid/repo?fingerprint=${meta.fingerprint}`,
    fdroidDeepLink: `fdroidrepos://${parsed.host}/fdroid/repo?fingerprint=${meta.fingerprint}`,
    fingerprintFormatted: formatFingerprint(meta.fingerprint),
  }
}

export function fdroidMetaEtag(meta: FdroidRepoMeta): string {
  return `"fdroid-${meta.fingerprint.slice(0, 12)}-${Date.parse(meta.updatedAt)}"`
}
