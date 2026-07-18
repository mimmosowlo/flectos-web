// POST|GET /api/nip05/cron — ALIAS DEPRECATO di /api/cron.
//
// Storicamente la manutenzione delle scadenze viveva qui (solo NIP-05). Ora il
// cron è unificato (names + entitlements generici) e la logica è in lib/cron.ts.
// Questo endpoint resta come alias per non rompere lo scheduler esterno già
// configurato: ripuntarlo su /api/cron è una riga di config, poi si può rimuovere.
// Spec: design interno Fase 0 (payment rail generico) §5.3.

import type { Env } from '../../lib/db'
import { handleCron } from '../../lib/cron'

export const onRequest: PagesFunction<Env> = async ({ request, env }) => handleCron(request, env)
