import { describe, expect, it, vi } from 'vitest'

vi.mock('../tick', () => ({
  runPushTick: vi.fn(async () => ({ push_pubkeys: 0, push_sent: 0, push_pruned: 0 })),
}))

import { onRequestPost } from '../../../api/push/tick'
import { runPushTick } from '../tick'

const SECRET = 's3cr3t-with-enough-entropy-0123456789'

async function call(authorization?: string, secret: string | null = SECRET): Promise<Response> {
  const headers = authorization === undefined ? {} : { Authorization: authorization }
  return (await onRequestPost({
    env: { DB: {} as D1Database, PUSH_NOTIFY_SECRET: secret ?? undefined },
    request: new Request('https://flectos.com/api/push/tick', { method: 'POST', headers }),
  } as never)) as Response
}

describe('POST /api/push/tick auth', () => {
  it('runs the tick only with the exact bearer secret', async () => {
    expect((await call(`Bearer ${SECRET}`)).status).toBe(200)
    expect(runPushTick).toHaveBeenCalledTimes(1)
  })

  it('rejects missing, malformed, prefix and same-length wrong tokens', async () => {
    vi.mocked(runPushTick).mockClear()
    for (const auth of [undefined, SECRET, `Basic ${SECRET}`, `Bearer ${SECRET.slice(0, -1)}`, `Bearer ${SECRET.slice(0, -1)}X`, 'Bearer ']) {
      expect((await call(auth)).status).toBe(401)
    }
    expect(runPushTick).not.toHaveBeenCalled()
  })

  it('is not configured without a secret', async () => {
    expect((await call(`Bearer ${SECRET}`, null)).status).toBe(503)
  })
})
