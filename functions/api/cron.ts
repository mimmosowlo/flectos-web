// GET|POST /api/cron — manutenzione periodica unificata (names + entitlements).
// Endpoint canonico: da chiamare con uno scheduler esterno (Bearer CRON_SECRET).
// La logica vive in lib/cron.ts, condivisa con l'alias /api/nip05/cron.
// Spec: design interno Fase 0 (payment rail generico) §5.3.

import type { Env } from '../lib/db'
import { handleCron } from '../lib/cron'

export const onRequest: PagesFunction<Env> = async ({ request, env }) => handleCron(request, env)
