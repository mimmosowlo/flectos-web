// GET/HEAD /api/fdroid/info
//
// Returns public metadata (repository URL, fdroidrepos:// deep link, and
// SHA-256 certificate fingerprint) for the personal F-Droid repository stored
// in R2 (`ANDROID_RELEASES_BUCKET`, key `fdroid/meta.json`).
import type { Env } from '../../lib/db'
import {
  FDROID_META_KEY,
  buildFdroidInfoResponse,
  fdroidMetaEtag,
  parseFdroidMeta,
} from '../../lib/fdroidRepo'

const NO_INDEX = 'noindex, nofollow'

function jsonRes(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Robots-Tag': NO_INDEX,
      ...extra,
    },
  })
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonRes({ error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD' })
  }

  const bucket = env.ANDROID_RELEASES_BUCKET
  if (!bucket) {
    return jsonRes({ error: 'releases_unconfigured' }, 503, { 'Cache-Control': 'no-store' })
  }

  const obj = await bucket.get(FDROID_META_KEY)
  if (!obj) {
    return jsonRes({ error: 'fdroid_not_published' }, 404, { 'Cache-Control': 'no-store' })
  }

  const meta = parseFdroidMeta(await obj.text())
  if (!meta) {
    return jsonRes({ error: 'invalid_fdroid_meta' }, 502, { 'Cache-Control': 'no-store' })
  }

  const etag = fdroidMetaEtag(meta)
  const inm = request.headers.get('If-None-Match')
  if (inm && inm.split(',').some((tag) => tag.trim() === etag || tag.trim() === '*')) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': 'public, max-age=300',
        'X-Robots-Tag': NO_INDEX,
      },
    })
  }

  const origin = new URL(request.url).origin
  const payload = buildFdroidInfoResponse(meta, origin)
  const body = request.method === 'HEAD' ? null : JSON.stringify(payload)
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ETag: etag,
      'Cache-Control': 'public, max-age=300',
      'X-Robots-Tag': NO_INDEX,
    },
  })
}
