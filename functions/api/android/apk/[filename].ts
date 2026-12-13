// GET/HEAD /api/android/apk/:filename
//
// Serve i soli APK ufficiali direct (directPlay / directFoss) da R2
// (`ANDROID_RELEASES_BUCKET`, prefisso `android/`). Il nome file è validato
// contro una allowlist stretta: nessun path traversal, nessun altro oggetto R2.
import type { Env } from '../../../lib/db'
import { ANDROID_APK_PREFIX, isValidApkFilename } from '../../../lib/androidReleases'
import { parseRange } from '../../../lib/blossom/http'

const NO_INDEX = 'noindex, nofollow'
const APK_MIME = 'application/vnd.android.package-archive'

function jsonErr(error: string, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Robots-Tag': NO_INDEX,
      'Cache-Control': 'no-store',
      ...extra,
    },
  })
}

export const onRequest: PagesFunction<Env> = async ({ request, params, env }) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonErr('method_not_allowed', 405, { Allow: 'GET, HEAD' })
  }

  const filename = String(params.filename ?? '')
  if (!isValidApkFilename(filename)) {
    return jsonErr('invalid_filename', 400)
  }

  const bucket = env.ANDROID_RELEASES_BUCKET
  if (!bucket) {
    return jsonErr('releases_unconfigured', 503)
  }

  const key = `${ANDROID_APK_PREFIX}${filename}`
  const meta = await bucket.head(key)
  if (!meta) {
    return jsonErr('apk_not_found', 404)
  }

  const etag = meta.httpEtag || `"${meta.etag}"`
  const inm = request.headers.get('If-None-Match')
  if (inm && inm.split(',').some((tag) => tag.trim() === etag || tag.trim() === '*')) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Robots-Tag': NO_INDEX,
      },
    })
  }

  const baseHeaders = (contentLength: number): Headers =>
    new Headers({
      'Content-Type': APK_MIME,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(contentLength),
      ETag: etag,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Robots-Tag': NO_INDEX,
    })

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers: baseHeaders(meta.size) })
  }

  const rangeHeader = request.headers.get('Range')
  if (rangeHeader) {
    const r = parseRange(rangeHeader, meta.size)
    if (r === 'unsatisfiable') {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${meta.size}`,
          'Accept-Ranges': 'bytes',
          'X-Robots-Tag': NO_INDEX,
        },
      })
    }
    if (r) {
      const partial = await bucket.get(key, { range: { offset: r.offset, length: r.length } })
      if (!partial) return jsonErr('apk_not_found', 404)
      const headers = baseHeaders(r.length)
      headers.set('Content-Range', `bytes ${r.offset}-${r.offset + r.length - 1}/${meta.size}`)
      return new Response(partial.body, { status: 206, headers })
    }
  }

  const obj = await bucket.get(key)
  if (!obj) return jsonErr('apk_not_found', 404)
  return new Response(obj.body, { status: 200, headers: baseHeaders(obj.size) })
}
