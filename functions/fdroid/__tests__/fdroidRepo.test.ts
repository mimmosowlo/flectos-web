import { describe, expect, it } from 'vitest'
import {
  FDROID_META_KEY,
  FDROID_REPO_PREFIX,
  buildFdroidInfoResponse,
  isValidFdroidRepoPath,
  normalizeFdroidRepoPath,
  parseFdroidMeta,
} from '../../lib/fdroidRepo'
import { onRequest as repoHandler } from '../repo/[[path]]'
import { onRequest as infoHandler } from '../../api/fdroid/info'

const FP_LOWER = '3b7e93b1fe32c6e35a93d6ddfc5afbeb1239a7c6ea6af20ff33ed53cdc38b04a'
const FP_UPPER = FP_LOWER.toUpperCase()
const FP_COLON = FP_UPPER.match(/.{2}/g)!.join(':')

const VALID_META = {
  fingerprint: FP_UPPER,
  updatedAt: '2026-12-21T19:00:00Z',
  latestVersionName: '0.1.5.t',
  latestVersionCode: 10520,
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
  params: Record<string, string | string[]> = {},
) {
  return handler({
    request: new Request(url, init),
    env,
    params,
  } as never)
}

describe('fdroidRepo helpers', () => {
  it('accepts allowlisted repository paths and rejects unsafe paths', () => {
    const allowed = [
      'entry.jar',
      'index-v2.json',
      'index-v1.jar',
      'diff/1734790000000.json',
      'flectos-v0.1.5.t-foss.apk',
      'flectos-v0.1.5.t-foss.apk.asc',
      'icons/com.flectos.app.10520.png',
      'icons-320/com.flectos.app.10520.png',
      'com.flectos.app/it-IT/phoneScreenshots/1.png',
      'com.flectos.app/en-US/icon_abc123.png',
      'com.flectos.app/en-US/icon_KZhUlk8Y3QgOYlXRPSgxC6kmDLlw6qPdZMLwVjE4QfQ=.png',
    ]
    for (const p of allowed) {
      expect(normalizeFdroidRepoPath(p), p).toBe(p)
      expect(isValidFdroidRepoPath(p), p).toBe(true)
    }

    const rejected = [
      '../android/latest.json',
      '.hidden',
      'keystore.p12',
      'config.yml',
      'index.html',
      'icons/xss.svg',
      'com.other.app/en-US/1.png',
      'diff/abc.json',
      'foo%2fbar.apk',
      'icons\\bad.png',
    ]
    for (const p of rejected) {
      const normalized = normalizeFdroidRepoPath(p)
      expect(normalized !== null && isValidFdroidRepoPath(normalized), p).toBe(false)
    }
  })

  it('normalizes fingerprint and builds deep links cleanly', () => {
    const meta = parseFdroidMeta(
      JSON.stringify({
        fingerprint: FP_COLON.toLowerCase(),
        updatedAt: '2026-12-21T19:00:00Z',
        latestVersionName: '0.1.5.t',
        latestVersionCode: 10520,
      }),
    )
    expect(meta).toEqual(VALID_META)

    const info = buildFdroidInfoResponse(meta!, 'https://flectos.com')
    expect(info.repoUrl).toBe('https://flectos.com/fdroid/repo')
    expect(info.httpsAddUrl).toBe(`https://flectos.com/fdroid/repo?fingerprint=${FP_UPPER}`)
    expect(info.fdroidDeepLink).toBe(`fdroidrepos://flectos.com/fdroid/repo?fingerprint=${FP_UPPER}`)
    expect(info.fingerprintFormatted).toBe(FP_UPPER.match(/.{4}/g)!.join(' '))

    expect(parseFdroidMeta('{')).toBeNull()
    expect(parseFdroidMeta(JSON.stringify({ ...VALID_META, fingerprint: 'abcd' }))).toBeNull()
    expect(parseFdroidMeta(JSON.stringify({ ...VALID_META, updatedAt: 'not-a-date' }))).toBeNull()
    expect(parseFdroidMeta(JSON.stringify({ ...VALID_META, latestVersionCode: -5 }))).toBeNull()
  })
})

describe('/fdroid/repo/[[path]]', () => {
  it('redirects bare /fdroid/repo and rejects invalid methods/paths/missing bucket', async () => {
    const rUndefined = await callFn(repoHandler, 'https://flectos.com/fdroid/repo')
    expect(rUndefined.status).toBe(302)
    expect(rUndefined.headers.get('Location')).toBe('https://flectos.com/#/beta')

    const rEmpty = await callFn(repoHandler, 'https://flectos.com/fdroid/repo/', {}, {}, { path: '' })
    expect(rEmpty.status).toBe(302)
    expect(rEmpty.headers.get('Location')).toBe('https://flectos.com/#/beta')

    const rMethod = await callFn(repoHandler, 'https://flectos.com/fdroid/repo/entry.jar', { method: 'POST' })
    expect(rMethod.status).toBe(405)

    const rNoBucket = await callFn(
      repoHandler,
      'https://flectos.com/fdroid/repo/entry.jar',
      {},
      {},
      { path: 'entry.jar' },
    )
    expect(rNoBucket.status).toBe(503)

    const bucket = fakeR2({})
    const rBad = await callFn(
      repoHandler,
      'https://flectos.com/fdroid/repo/../android/latest.json',
      {},
      { ANDROID_RELEASES_BUCKET: bucket },
      { path: '../android/latest.json' },
    )
    expect(rBad.status).toBe(400)

    const rMissing = await callFn(
      repoHandler,
      'https://flectos.com/fdroid/repo/entry.jar',
      {},
      { ANDROID_RELEASES_BUCKET: bucket },
      { path: 'entry.jar' },
    )
    expect(rMissing.status).toBe(404)
  })

  it('serves mutable index files with short revalidate caching and 304 ETag support', async () => {
    const bucket = fakeR2({ [`${FDROID_REPO_PREFIX}index-v2.json`]: '{"repo":{}}' })
    const res = await callFn(
      repoHandler,
      'https://flectos.com/fdroid/repo/index-v2.json',
      {},
      { ANDROID_RELEASES_BUCKET: bucket },
      { path: 'index-v2.json' },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8')
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300, must-revalidate')
    const etag = res.headers.get('ETag')
    expect(etag).toBeTruthy()
    expect(await res.text()).toBe('{"repo":{}}')

    const cached = await callFn(
      repoHandler,
      'https://flectos.com/fdroid/repo/index-v2.json',
      { headers: { 'If-None-Match': etag! } },
      { ANDROID_RELEASES_BUCKET: bucket },
      { path: 'index-v2.json' },
    )
    expect(cached.status).toBe(304)
    expect(cached.headers.get('Cache-Control')).toBe('public, max-age=300, must-revalidate')
  })

  it('serves APK with immutable cache, attachment header, HEAD and Range support', async () => {
    const name = 'flectos-v0.1.5.t-foss.apk'
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6])
    const bucket = fakeR2({ [`${FDROID_REPO_PREFIX}${name}`]: bytes })

    const res = await callFn(
      repoHandler,
      `https://flectos.com/fdroid/repo/${name}`,
      {},
      { ANDROID_RELEASES_BUCKET: bucket },
      { path: name },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/vnd.android.package-archive')
    expect(res.headers.get('Content-Disposition')).toBe(`attachment; filename="${name}"`)
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes)

    const headRes = await callFn(
      repoHandler,
      `https://flectos.com/fdroid/repo/${name}`,
      { method: 'HEAD' },
      { ANDROID_RELEASES_BUCKET: bucket },
      { path: name },
    )
    expect(headRes.status).toBe(200)
    expect(headRes.headers.get('Content-Length')).toBe('10')
    expect(await headRes.text()).toBe('')

    const partial = await callFn(
      repoHandler,
      `https://flectos.com/fdroid/repo/${name}`,
      { headers: { Range: 'bytes=0-3' } },
      { ANDROID_RELEASES_BUCKET: bucket },
      { path: name },
    )
    expect(partial.status).toBe(206)
    expect(partial.headers.get('Content-Range')).toBe('bytes 0-3/10')
    expect(new Uint8Array(await partial.arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))

    const badRange = await callFn(
      repoHandler,
      `https://flectos.com/fdroid/repo/${name}`,
      { headers: { Range: 'bytes=50-60' } },
      { ANDROID_RELEASES_BUCKET: bucket },
      { path: name },
    )
    expect(badRange.status).toBe(416)
    expect(badRange.headers.get('Content-Range')).toBe('bytes */10')
  })
})

describe('/api/fdroid/info', () => {
  it('handles missing bucket, missing meta and invalid JSON', async () => {
    const r503 = await callFn(infoHandler, 'https://flectos.com/api/fdroid/info')
    expect(r503.status).toBe(503)

    const r404 = await callFn(
      infoHandler,
      'https://flectos.com/api/fdroid/info',
      {},
      { ANDROID_RELEASES_BUCKET: fakeR2({}) },
    )
    expect(r404.status).toBe(404)

    const r502 = await callFn(
      infoHandler,
      'https://flectos.com/api/fdroid/info',
      {},
      { ANDROID_RELEASES_BUCKET: fakeR2({ [FDROID_META_KEY]: '{broken' }) },
    )
    expect(r502.status).toBe(502)
  })

  it('serves repository info with ETag and 304 support', async () => {
    const bucket = fakeR2({ [FDROID_META_KEY]: JSON.stringify(VALID_META) })
    const res = await callFn(
      infoHandler,
      'https://flectos.com/api/fdroid/info',
      {},
      { ANDROID_RELEASES_BUCKET: bucket },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    const etag = res.headers.get('ETag')
    expect(etag).toBeTruthy()
    const body = (await res.json()) as Record<string, unknown>
    expect(body.repoUrl).toBe('https://flectos.com/fdroid/repo')
    expect(body.httpsAddUrl).toBe(`https://flectos.com/fdroid/repo?fingerprint=${FP_UPPER}`)
    expect(body.fdroidDeepLink).toBe(`fdroidrepos://flectos.com/fdroid/repo?fingerprint=${FP_UPPER}`)
    expect(body.fingerprint).toBe(FP_UPPER)

    const cached = await callFn(
      infoHandler,
      'https://flectos.com/api/fdroid/info',
      { headers: { 'If-None-Match': etag! } },
      { ANDROID_RELEASES_BUCKET: bucket },
    )
    expect(cached.status).toBe(304)
  })
})
