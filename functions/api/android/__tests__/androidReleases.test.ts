import { describe, it, expect } from 'vitest'
import {
  ANDROID_APK_PREFIX,
  ANDROID_MANIFEST_KEY,
  isValidApkFilename,
  parseAndroidManifest,
} from '../../../lib/androidReleases'
import { onRequest as latestHandler } from '../latest'
import { onRequest as apkHandler } from '../apk/[filename]'

const SHA_PLAY = 'a'.repeat(64)
const SHA_FOSS = 'b'.repeat(64)

const VALID_MANIFEST = {
  versionCode: 10504,
  versionName: '0.1.5.d',
  minVersionCode: 10500,
  publishedAt: '2026-12-13T21:00:00Z',
  notes: {
    it: 'Aggiornamenti automatici in-app e fix vari.',
    en: 'In-app self-updater and bug fixes.',
  },
  apks: {
    directPlay: {
      filename: 'flectos-v0.1.5.d-direct-play.apk',
      sha256: SHA_PLAY,
      size: 42_000_000,
    },
    directFoss: {
      filename: 'flectos-v0.1.5.d-direct-foss.apk',
      sha256: SHA_FOSS,
      size: 40_000_000,
    },
  },
}

function fakeR2(entries: Record<string, Uint8Array | string>) {
  const map = new Map<string, Uint8Array>()
  for (const [k, v] of Object.entries(entries)) {
    map.set(k, typeof v === 'string' ? new TextEncoder().encode(v) : v)
  }
  return {
    async head(key: string) {
      const data = map.get(key)
      if (!data) return null
      return { size: data.byteLength, etag: `etag-${key}`, httpEtag: `"etag-${key}"` }
    },
    async get(key: string, opts?: { range?: { offset: number; length: number } }) {
      const data = map.get(key)
      if (!data) return null
      const slice = opts?.range
        ? data.slice(opts.range.offset, opts.range.offset + opts.range.length)
        : data
      return {
        size: slice.byteLength,
        etag: `etag-${key}`,
        httpEtag: `"etag-${key}"`,
        body: slice,
        async text() {
          return new TextDecoder().decode(slice)
        },
      }
    },
  } as unknown as R2Bucket
}

function callFn(
  handler: PagesFunction<any>,
  url: string,
  init: RequestInit = {},
  env: Record<string, unknown> = {},
  params: Record<string, string> = {},
) {
  return handler({
    request: new Request(url, init),
    env,
    params,
  } as never)
}

describe('androidReleases validation', () => {
  it('accetta solo nomi APK directPlay/directFoss nel formato canonico', () => {
    expect(isValidApkFilename('flectos-v0.1.5.d-direct-play.apk')).toBe(true)
    expect(isValidApkFilename('flectos-v0.1.5.d-direct-foss.apk')).toBe(true)
    expect(isValidApkFilename('flectos-v0.1.5.d.apk')).toBe(false)
    expect(isValidApkFilename('../secrets.json')).toBe(false)
    expect(isValidApkFilename('flectos-v0.1.5.d-direct-play.apk.exe')).toBe(false)
  })

  it('rifiuta manifest con sha256 invalido, variant scambiate o size fuori scala', () => {
    expect(parseAndroidManifest(JSON.stringify(VALID_MANIFEST))).not.toBeNull()
    expect(parseAndroidManifest('{')).toBeNull()
    expect(
      parseAndroidManifest(
        JSON.stringify({
          ...VALID_MANIFEST,
          apks: {
            ...VALID_MANIFEST.apks,
            directPlay: { ...VALID_MANIFEST.apks.directPlay, sha256: 'zz' },
          },
        }),
      ),
    ).toBeNull()
    expect(
      parseAndroidManifest(
        JSON.stringify({
          ...VALID_MANIFEST,
          apks: {
            directPlay: VALID_MANIFEST.apks.directFoss,
            directFoss: VALID_MANIFEST.apks.directPlay,
          },
        }),
      ),
    ).toBeNull()
  })
})

describe('/api/android/latest', () => {
  it('risponde 503 se ANDROID_RELEASES_BUCKET non è configurato', async () => {
    const res = await callFn(latestHandler, 'https://flectos.com/api/android/latest')
    expect(res.status).toBe(503)
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
  })

  it('serve manifest arricchito con URL assoluti e supporta ETag / 304', async () => {
    const bucket = fakeR2({ [ANDROID_MANIFEST_KEY]: JSON.stringify(VALID_MANIFEST) })
    const res = await callFn(latestHandler, 'https://flectos.com/api/android/latest', {}, {
      ANDROID_RELEASES_BUCKET: bucket,
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    const etag = res.headers.get('ETag')
    expect(etag).toBeTruthy()
    const body = await res.json() as any
    expect(body.versionCode).toBe(10504)
    expect(body.apks.directPlay.url).toBe('https://flectos.com/api/android/apk/flectos-v0.1.5.d-direct-play.apk')
    expect(body.apks.directFoss.url).toBe('https://flectos.com/api/android/apk/flectos-v0.1.5.d-direct-foss.apk')

    const cached = await callFn(
      latestHandler,
      'https://flectos.com/api/android/latest',
      { headers: { 'If-None-Match': etag! } },
      { ANDROID_RELEASES_BUCKET: bucket },
    )
    expect(cached.status).toBe(304)
  })
})

describe('/api/android/apk/[filename]', () => {
  it('blocca nomi file non conformi o path traversal con 400', async () => {
    const bucket = fakeR2({})
    const res = await callFn(
      apkHandler,
      'https://flectos.com/api/android/apk/..%2Flatest.json',
      {},
      { ANDROID_RELEASES_BUCKET: bucket },
      { filename: '../latest.json' },
    )
    expect(res.status).toBe(400)
  })

  it('serve l’APK con Content-Type corretto, Range e header noindex', async () => {
    const name = 'flectos-v0.1.5.d-direct-play.apk'
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6])
    const bucket = fakeR2({ [`${ANDROID_APK_PREFIX}${name}`]: bytes })

    const res = await callFn(
      apkHandler,
      `https://flectos.com/api/android/apk/${name}`,
      {},
      { ANDROID_RELEASES_BUCKET: bucket },
      { filename: name },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/vnd.android.package-archive')
    expect(res.headers.get('Content-Disposition')).toBe(`attachment; filename="${name}"`)
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes)

    const partial = await callFn(
      apkHandler,
      `https://flectos.com/api/android/apk/${name}`,
      { headers: { Range: 'bytes=0-3' } },
      { ANDROID_RELEASES_BUCKET: bucket },
      { filename: name },
    )
    expect(partial.status).toBe(206)
    expect(partial.headers.get('Content-Range')).toBe('bytes 0-3/10')
    expect(new Uint8Array(await partial.arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))
  })
})
