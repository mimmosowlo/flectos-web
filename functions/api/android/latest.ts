// GET/HEAD /api/android/latest
//
// Restituisce il manifest dell'ultima release Android direct (directPlay e
// directFoss) letto da R2 (`ANDROID_RELEASES_BUCKET`, chiave `android/latest.json`).
// Nessuna autenticazione e nessun dato utente: l'app Android chiama questo
// endpoint in modo anonimo (con If-None-Match) per scoprire gli aggiornamenti.
import type { Env } from '../../lib/db'
import {
  ANDROID_MANIFEST_KEY,
  buildLatestResponse,
  manifestEtag,
  parseAndroidManifest,
} from '../../lib/androidReleases'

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

  const obj = await bucket.get(ANDROID_MANIFEST_KEY)
  if (!obj) {
    return jsonRes({ error: 'no_release_published' }, 404, { 'Cache-Control': 'no-store' })
  }

  const manifest = parseAndroidManifest(await obj.text())
  if (!manifest) {
    return jsonRes({ error: 'invalid_release_manifest' }, 502, { 'Cache-Control': 'no-store' })
  }

  const etag = manifestEtag(manifest)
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
  const payload = buildLatestResponse(manifest, origin)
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
