// Contratto e validazione delle release Android direct (directPlay / directFoss)
// ospitate su Cloudflare R2 (chiavi `android/latest.json` e `android/<apk>`).

export const ANDROID_MANIFEST_KEY = 'android/latest.json'
export const ANDROID_APK_PREFIX = 'android/'
export const MAX_APK_BYTES = 150 * 1024 * 1024 // 150 MiB

export const APK_FILENAME_RE =
  /^flectos-v[0-9]+\.[0-9]+\.[0-9]+\.[a-z]-direct-(play|foss)\.apk$/
const VERSION_NAME_RE = /^[0-9]+\.[0-9]+\.[0-9]+\.[a-z]$/
const HEX64_RE = /^[0-9a-f]{64}$/

export interface AndroidApkArtifact {
  filename: string
  sha256: string
  size: number
}

export interface AndroidReleaseNotes {
  it?: string
  en?: string
}

export interface AndroidReleaseManifest {
  versionCode: number
  versionName: string
  minVersionCode: number
  publishedAt: string
  notes: AndroidReleaseNotes
  apks: {
    directPlay: AndroidApkArtifact
    directFoss: AndroidApkArtifact
  }
}

export interface AndroidLatestApkResponse extends AndroidApkArtifact {
  url: string
}

export interface AndroidLatestResponse {
  versionCode: number
  versionName: string
  minVersionCode: number
  publishedAt: string
  notes: AndroidReleaseNotes
  apks: {
    directPlay: AndroidLatestApkResponse
    directFoss: AndroidLatestApkResponse
  }
}

export function isValidApkFilename(name: string): boolean {
  return APK_FILENAME_RE.test(name)
}

function parseArtifact(
  raw: unknown,
  expectedSuffix: '-direct-play.apk' | '-direct-foss.apk',
): AndroidApkArtifact | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.filename !== 'string' || !isValidApkFilename(r.filename)) return null
  if (!r.filename.endsWith(expectedSuffix)) return null
  if (typeof r.sha256 !== 'string' || !HEX64_RE.test(r.sha256.toLowerCase())) return null
  if (
    typeof r.size !== 'number' ||
    !Number.isInteger(r.size) ||
    r.size <= 0 ||
    r.size > MAX_APK_BYTES
  ) {
    return null
  }
  return {
    filename: r.filename,
    sha256: r.sha256.toLowerCase(),
    size: r.size,
  }
}

export function parseAndroidManifest(raw: string): AndroidReleaseManifest | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const m = parsed as Record<string, unknown>

  if (
    typeof m.versionCode !== 'number' ||
    !Number.isInteger(m.versionCode) ||
    m.versionCode <= 0
  ) {
    return null
  }
  if (typeof m.versionName !== 'string' || !VERSION_NAME_RE.test(m.versionName)) {
    return null
  }
  const minVersionCode =
    m.minVersionCode === undefined
      ? 0
      : typeof m.minVersionCode === 'number' &&
          Number.isInteger(m.minVersionCode) &&
          m.minVersionCode >= 0
        ? m.minVersionCode
        : -1
  if (minVersionCode < 0) return null

  if (typeof m.publishedAt !== 'string' || Number.isNaN(Date.parse(m.publishedAt))) {
    return null
  }

  const notes: AndroidReleaseNotes = {}
  if (m.notes && typeof m.notes === 'object') {
    const n = m.notes as Record<string, unknown>
    if (typeof n.it === 'string') notes.it = n.it.slice(0, 2000)
    if (typeof n.en === 'string') notes.en = n.en.slice(0, 2000)
  }

  if (!m.apks || typeof m.apks !== 'object') return null
  const apksObj = m.apks as Record<string, unknown>
  const directPlay = parseArtifact(apksObj.directPlay, '-direct-play.apk')
  const directFoss = parseArtifact(apksObj.directFoss, '-direct-foss.apk')
  if (!directPlay || !directFoss) return null

  return {
    versionCode: m.versionCode,
    versionName: m.versionName,
    minVersionCode,
    publishedAt: m.publishedAt,
    notes,
    apks: { directPlay, directFoss },
  }
}

export function buildLatestResponse(
  manifest: AndroidReleaseManifest,
  origin: string,
): AndroidLatestResponse {
  const base = origin.replace(/\/+$/, '')
  return {
    versionCode: manifest.versionCode,
    versionName: manifest.versionName,
    minVersionCode: manifest.minVersionCode,
    publishedAt: manifest.publishedAt,
    notes: manifest.notes,
    apks: {
      directPlay: {
        ...manifest.apks.directPlay,
        url: `${base}/api/android/apk/${manifest.apks.directPlay.filename}`,
      },
      directFoss: {
        ...manifest.apks.directFoss,
        url: `${base}/api/android/apk/${manifest.apks.directFoss.filename}`,
      },
    },
  }
}

export function manifestEtag(manifest: AndroidReleaseManifest): string {
  return `"android-v${manifest.versionCode}-${manifest.apks.directPlay.sha256.slice(0, 12)}"`
}
