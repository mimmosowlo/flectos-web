// GET /api/push/vapid-public — chiave pubblica VAPID per il client (Web Push).
// Pubblica per costruzione (è l'applicationServerKey inviato al browser). null se
// il push non è configurato. Spec: design interno Fase 3 (push gateway) §3.2.

import type { Env } from '../../lib/db'

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  return new Response(JSON.stringify({ publicKey: env.VAPID_PUBLIC ?? null }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
  })
}
