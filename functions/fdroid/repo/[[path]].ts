// GET/HEAD /fdroid/repo/[[path]]
//
// Serves the signed personal F-Droid repository files from Cloudflare R2
// (`ANDROID_RELEASES_BUCKET`, prefix `fdroid/repo/`). Only strictly allowlisted
// index, diff, APK, signature, icon, and screenshot paths are exposed.
import type { Env } from '../../lib/db'
import { parseRange } from '../../lib/blossom/http'
import {
  FDROID_REPO_PREFIX,
  fdroidCacheControl,
  fdroidContentType,
  isValidFdroidRepoPath,
  normalizeFdroidRepoPath,
} from '../../lib/fdroidRepo'

function jsonErr(error: string, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extra,
    },
  })
}

export const onRequest: PagesFunction<Env> = async ({ request, params, env }) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonErr('method_not_allowed', 405, { Allow: 'GET, HEAD' })
  }

  const relPath = normalizeFdroidRepoPath(params.path as string | string[] | undefined)
  if (relPath === null) {
    return jsonErr('invalid_path', 400)
  }
  if (relPath === '') {
    return Response.redirect(`${new URL(request.url).origin}/#/beta`, 302)
  }
  if (!isValidFdroidRepoPath(relPath)) {
    return jsonErr('invalid_path', 400)
  }

  const bucket = env.ANDROID_RELEASES_BUCKET
  if (!bucket) {
    return jsonErr('releases_unconfigured', 503)
  }

  const key = `${FDROID_REPO_PREFIX}${relPath}`
  const meta = await bucket.head(key)
  if (!meta) {
    return jsonErr('not_found', 404)
  }

  const etag = meta.httpEtag || `"${meta.etag}"`
  const cacheControl = fdroidCacheControl(relPath)
  const inm = request.headers.get('If-None-Match')
  if (inm && inm.split(',').some((tag) => tag.trim() === etag || tag.trim() === '*')) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': cacheControl,
        'Access-Control-Allow-Origin': '*',
      },
    })
  }

  const baseHeaders = (contentLength: number): Headers => {
    const h = new Headers({
      'Content-Type': fdroidContentType(relPath),
      'Content-Length': String(contentLength),
      ETag: etag,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
    })
    if (relPath.toLowerCase().endsWith('.apk')) {
      h.set('Content-Disposition', `attachment; filename="${relPath}"`)
    }
    return h
  }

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
          'Access-Control-Allow-Origin': '*',
        },
      })
    }
    if (r) {
      const partial = await bucket.get(key, { range: { offset: r.offset, length: r.length } })
      if (!partial) return jsonErr('not_found', 404)
      const headers = baseHeaders(r.length)
      headers.set('Content-Range', `bytes ${r.offset}-${r.offset + r.length - 1}/${meta.size}`)
      return new Response(partial.body, { status: 206, headers })
    }
  }

  const obj = await bucket.get(key)
  if (!obj) return jsonErr('not_found', 404)
  return new Response(obj.body, { status: 200, headers: baseHeaders(obj.size) })
}
