import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools'

const leggi = (p: string) => readFileSync(p, 'utf8')

function tsFiles(dir: string, acc: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) {
      if (nome === '__tests__') continue
      tsFiles(p, acc)
    } else if (/\.tsx?$/.test(nome)) acc.push(p)
  }
  return acc
}

describe('la verifica dei wrap dell\'inbox sta nel consumatore, e c\'è (FL-15 / SEC-01)', () => {
  it('il seal si verifica PRIMA di decifrarne il contenuto', () => {
    const src = leggi('src/lib/nostr/nip17.ts')
    const verifiche = [...src.matchAll(/verifySealSchnorr\(seal\)/g)].map((m) => m.index ?? -1)
    const decifrature = [
      ...src.matchAll(/nip44Decrypt\(seal\.content|nip44\.decrypt\(seal\.pubkey, seal\.content/g),
    ].map((m) => m.index ?? -1)
    expect(verifiche).toHaveLength(2) // unwrapGiftWrap + unwrapGiftWrapNip07
    expect(decifrature).toHaveLength(2)
    for (const d of decifrature) {
      const inizio = src.lastIndexOf('async function', d)
      const corpo = src.slice(inizio, d)
      expect(corpo).toMatch(/verifySealSchnorr\(seal\)/)
    }
    expect(src).toContain('event.kind !== 1059 || !verifyFreshEvent(event)')
  })

  it('il rumor è legato al seal: mittente e hash', () => {
    const src = leggi('src/lib/nostr/nip17.ts')
    expect(src).toContain('rumor.pubkey !== seal.pubkey')
    expect(src).toContain('rumor.id !== getEventHash(rumor)')
  })

  it('il signaling delle chiamate usa `verifyEvent`, non la sola firma sull\'id dichiarato', () => {
    const src = leggi('src/lib/calls/ephemeralWrap.ts')
    expect(src).toContain('verifyEvent(inner)')
    expect(src).toMatch(/SIGNAL_MAX_AGE_SEC/)
  })

  it('l\'inbox e ChatLayout verificano gli eventi in ingresso con allowlist esplicita (SEC-01)', () => {
    const inboxSrc = leggi('src/lib/nostr/inbox.ts')
    expect(inboxSrc).toContain('isValidInboxEvent(')
    expect(inboxSrc).toContain('return verifyEvent({')
    const chiamanti = tsFiles('src')
      .filter((f) => f !== 'src/lib/nostr/inbox.ts')
      .filter((f) => /subscribeInbox\(/.test(leggi(f)))
    expect(chiamanti).toEqual(['src/components/chat/ChatLayout.tsx'])
    const layout = leggi('src/components/chat/ChatLayout.tsx')
    expect(layout).toContain('unwrapGiftWrapAny(')
    expect(layout).toContain('handleWrap(')
    expect(layout).toContain('if (!verifyEvent(event))')
  })
})

describe('SEC-01: validazione runtime su subscribeInbox (inclusi gruppi Tipo B)', () => {
  const ownerSk = generateSecretKey()
  const ownerPk = getPublicKey(ownerSk)
  const otherSk = generateSecretKey()
  const otherPk = getPublicKey(otherSk)
  const now = Math.floor(Date.now() / 1000)

  let lastWs: FakeWS | null = null
  class FakeWS {
    static OPEN = 1
    readyState = 1
    onopen: (() => void) | null = null
    onmessage: ((e: { data: string }) => void) | null = null
    onclose: (() => void) | null = null
    onerror: (() => void) | null = null
    inviati: string[] = []
    constructor(public url: string) { lastWs = this }
    send(d: string) { this.inviati.push(d) }
    close() { this.readyState = 3; this.onclose?.() }
  }

  beforeEach(async () => {
    lastWs = null
    vi.stubGlobal('WebSocket', FakeWS as unknown as typeof WebSocket)
    const { useSettingsStore } = await import('../store/settingsStore')
    useSettingsStore.setState({ inboxHost: 'wss://inbox.flectos.com' })
  })

  const makeValidEvents = () => ({
    dm1059: finalizeEvent({ kind: 1059, created_at: now, tags: [['p', ownerPk]], content: 'enc-dm' }, otherSk),
    grp1060: finalizeEvent({ kind: 1060, created_at: now, tags: [['g', 'grp-1']], content: 'enc-grp' }, otherSk),
    grp39100: finalizeEvent({ kind: 39100, created_at: now, tags: [['d', 'grp-1'], ['g', 'grp-1']], content: 'enc-meta' }, otherSk),
    grp39101: finalizeEvent({ kind: 39101, created_at: now, tags: [['d', 'grp-1'], ['g', 'grp-1']], content: 'enc-members' }, otherSk),
    call21059: finalizeEvent({ kind: 21059, created_at: now, tags: [['p', ownerPk]], content: 'enc-call' }, otherSk),
    hist30078: finalizeEvent({ kind: 30078, created_at: now, tags: [['d', 'flectos/calls']], content: 'enc-hist' }, ownerSk),
  })

  it('accetta 1059, 1060, 39100, 39101 su SUB, 21059 su SUB_CALLS e 30078 su SUB_CALL_HISTORY', async () => {
    const { subscribeInbox } = await import('../lib/nostr/inbox')
    const receivedEvents: Event[] = []
    const receivedCalls: Event[] = []
    const receivedHist: Event[] = []
    const stop = subscribeInbox(
      ownerPk,
      'nsec',
      (e) => receivedEvents.push(e),
      (e) => receivedCalls.push(e),
      (e) => receivedHist.push(e),
    )

    const ev = makeValidEvents()
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', ev.dm1059]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', ev.grp1060]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', ev.grp39100]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', ev.grp39101]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox-calls', ev.call21059]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox-call-history', ev.hist30078]) })

    expect(receivedEvents.map((e) => e.id)).toEqual([
      ev.dm1059.id,
      ev.grp1060.id,
      ev.grp39100.id,
      ev.grp39101.id,
    ])
    expect(receivedCalls.map((e) => e.id)).toEqual([ev.call21059.id])
    expect(receivedHist.map((e) => e.id)).toEqual([ev.hist30078.id])
    stop()
  })

  it('rifiuta firma invalida, id/content manomesso e pubkey spoofata per 1059, 1060, 39100, 39101 e kind non ammessi', async () => {
    const { subscribeInbox } = await import('../lib/nostr/inbox')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const receivedEvents: Event[] = []
    const receivedCalls: Event[] = []
    const receivedHist: Event[] = []
    const stop = subscribeInbox(
      ownerPk,
      'nsec',
      (e) => receivedEvents.push(e),
      (e) => receivedCalls.push(e),
      (e) => receivedHist.push(e),
    )

    const ev = makeValidEvents()
    const validList = [ev.dm1059, ev.grp1060, ev.grp39100, ev.grp39101]
    for (const item of validList) {
      lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', { ...item, sig: '0'.repeat(128) }]) })
      lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', { ...item, content: `${item.content}-tampered` }]) })
      lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', { ...item, pubkey: ownerPk }]) })
    }

    // 1059 con tag #p diverso
    const wrongP = finalizeEvent({ kind: 1059, created_at: now, tags: [['p', otherPk]], content: 'x' }, otherSk)
    // Kind non ammessi su SUB
    const kind1 = finalizeEvent({ kind: 1, created_at: now, tags: [], content: 'note' }, otherSk)
    const kind0 = finalizeEvent({ kind: 0, created_at: now, tags: [], content: '{}' }, otherSk)
    // 30078 firmato da autore diverso o d-tag sbagliato
    const badHistAuthor = finalizeEvent({ kind: 30078, created_at: now, tags: [['d', 'flectos/calls']], content: 'x' }, otherSk)
    const badHistD = finalizeEvent({ kind: 30078, created_at: now, tags: [['d', 'other']], content: 'x' }, ownerSk)

    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', wrongP]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', kind1]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', kind0]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox', ev.call21059]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox-calls', { ...ev.call21059, sig: 'f'.repeat(128) }]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox-call-history', badHistAuthor]) })
    lastWs!.onmessage!({ data: JSON.stringify(['EVENT', 'inbox-call-history', badHistD]) })

    expect(receivedEvents).toHaveLength(0)
    expect(receivedCalls).toHaveLength(0)
    expect(receivedHist).toHaveLength(0)
    stop()
    warnSpy.mockRestore()
  })
})
