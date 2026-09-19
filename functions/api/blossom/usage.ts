// POST /api/blossom/usage, uso storage della pubkey firmante (per la UI "Spazio").
// Firmato NIP-98. Ritorna byte usati + quota + tier corrente. Spec: sezione Spazio.

import { nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { getBlobUsage, resolveBlossomQuota } from '../../lib/blossom/blobs'
import { corpoErrore } from '../../lib/errore'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401)

  const usedBytes = await getBlobUsage(env.DB, auth.pubkey)
  const { quotaBytes, tier } = await resolveBlossomQuota(env.DB, auth.pubkey, now)
  return json({ usedBytes, quotaBytes, tier }, 200)
}
