import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent } from 'nostr-tools'
import type { EventTemplate } from 'nostr-tools'

const state = vi.hoisted(() => ({ delta: 0, mutate: false }))
vi.mock('../remoteSigner', () => ({
  isRemoteLogin: (login: string) => login === 'nip07' || login === 'nip46',
  getSigner: () => ({ signEvent: async (template: EventTemplate) => {
    if (state.mutate) template.created_at += state.delta
    return finalizeEvent({ ...template, created_at: template.created_at + (state.mutate ? 0 : state.delta) }, new Uint8Array(32).fill(1))
  } }),
}))
vi.mock('../../crypto/workerClient', () => ({
  getCryptoWorker: () => ({ signEvent: async (template: EventTemplate) =>
    finalizeEvent(template, new Uint8Array(32).fill(1)) }),
}))
import { signEventTemplate } from '../nip17Group'
import { GroupSignerTimestampError } from '../groupSigning'

const template = (kind: number): EventTemplate => ({ kind, created_at: 1_700_000_000, tags: [['g', 'group']], content: 'encrypted' })
beforeEach(() => { state.delta = 0; state.mutate = false })

describe.each(['nip07', 'nip46'] as const)('group control signing through %s', login => {
  it.each([39100, 39101])('rejects changed timestamps on kind %i', async kind => {
    state.delta = -1
    await expect(signEventTemplate(template(kind), login)).rejects.toBeInstanceOf(GroupSignerTimestampError)
  })
  it.each([39100, 39101])('preserves the exact requested timestamp on kind %i', async kind => {
    const request = template(kind)
    expect((await signEventTemplate(request, login)).created_at).toBe(request.created_at)
  })
  it('takes its snapshot before an extension can mutate the template', async () => {
    state.delta = 1; state.mutate = true
    await expect(signEventTemplate(template(39101), login)).rejects.toMatchObject({ code: 'GROUP_SIGNER_TIMESTAMP_MISMATCH' })
  })
  it('retains the existing timestamp policy for other kinds', async () => {
    state.delta = 10
    expect((await signEventTemplate(template(1060), login)).created_at).toBe(1_700_000_010)
  })
})

it('local worker signatures retain their timestamp', async () => {
  expect((await signEventTemplate(template(39101), 'nsec')).created_at).toBe(1_700_000_000)
})
