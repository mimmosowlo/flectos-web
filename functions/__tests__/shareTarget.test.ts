import { describe, expect, it } from 'vitest'
import { onRequestGet, onRequestPost } from '../share-target'

type HandlerCtx = Parameters<PagesFunction>[0]

function makeCtx(request: Request): HandlerCtx {
  return { request } as unknown as HandlerCtx
}

describe('share-target fail-safe Pages Function', () => {
  it('redirects POST requests with 303 and no-store without echoing payload', async () => {
    const fd = new FormData()
    fd.append('text', 'sensitive-secret-value')
    const req = new Request('https://flectos.com/share-target', {
      method: 'POST',
      body: fd,
    })
    const res = await onRequestPost(makeCtx(req))
    expect(res.status).toBe(303)
    expect(res.headers.get('Location')).toBe('/')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.text()).toBe('')
  })

  it('redirects GET requests with 303 and no-store without echoing query params', async () => {
    const req = new Request('https://flectos.com/share-target?text=secret&url=https://example.org', {
      method: 'GET',
    })
    const res = await onRequestGet(makeCtx(req))
    expect(res.status).toBe(303)
    expect(res.headers.get('Location')).toBe('/')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.text()).toBe('')
  })
})
