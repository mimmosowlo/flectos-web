// Gift wrap ephemeral kind:21059 (NIP-AC): round trip e — soprattutto — i casi in
// cui NON va accettato. Senza il seal di NIP-59 l'evento interno sta in chiaro
// dentro un wrap che chiunque può costruire: la verifica completa di id+firma è
// l'unica cosa che impedisce di attribuire ad Alice un evento riscritto da altri.
// Vedi ephemeralWrap.ts.
import { describe, it, expect, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import type { Event } from 'nostr-tools'
import { getConversationKey, encrypt, decrypt } from 'nostr-tools/nip44'

// Chiavi create prima dei mock: vi.mock è issato sopra gli import, quindi un
// `const` di modulo non sarebbe ancora inizializzato quando la factory gira.
const k = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return { alice: null as Uint8Array | null, bob: null as Uint8Array | null }
})

vi.mock('../../crypto/workerClient', async () => {
  const { finalizeEvent } = await import('nostr-tools')
  const nip44 = await import('nostr-tools/nip44')
  return {
    getCryptoWorker: () => ({
      // Il worker firma con la chiave locale dell'utente: qui è Alice, il mittente.
      signEvent: async (t: unknown) => finalizeEvent(t as never, k.alice!),
      // ...e decifra con la chiave locale del ricevente: qui è Bob, cioè noi.
      nip44Decrypt: async (ct: string, senderPubkey: string) =>
        nip44.decrypt(ct, nip44.getConversationKey(k.bob!, senderPubkey)),
    }),
  }
})

vi.mock('../../nostr/remoteSigner', () => ({
  isRemoteLogin: (m: string) => m === 'nip07' || m === 'nip46',
  getSigner: () => {
    throw new Error('percorso remoto non usato in questi test')
  },
  getFreshNip46Signer: async () => {
    throw new Error('percorso remoto non usato in questi test')
  },
}))

import {
  createEphemeralWrap,
  unwrapEphemeral,
  EPHEMERAL_WRAP_KIND,
  SIGNAL_MAX_AGE_SEC,
  MAX_WRAP_BYTES,
} from '../ephemeralWrap'
import { buildOffer, buildHangup, KIND_CALL_OFFER } from '../nipAC'

k.alice = generateSecretKey()
k.bob = generateSecretKey()
const ALICE = getPublicKey(k.alice)
const BOB = getPublicKey(k.bob)

const CALL_ID = '550e8400-e29b-41d4-a716-446655440000'
const SDP = 'v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0 8\r\na=rtpmap:111 opus/48000/2\r\n'
const nowSec = () => Math.floor(Date.now() / 1000)

const offerTemplate = () =>
  buildOffer({ callId: CALL_ID, recipientPubkey: BOB, sdp: SDP, callType: 'video' })

// Wrappa un oggetto arbitrario: serve a costruire i wrap ostili che
// createEphemeralWrap non produrrebbe mai.
function wrapRaw(inner: unknown, recipientPubkey = BOB, createdAt = nowSec()): Event {
  const ek = generateSecretKey()
  const content = encrypt(JSON.stringify(inner), getConversationKey(ek, recipientPubkey))
  return finalizeEvent(
    { kind: EPHEMERAL_WRAP_KIND, content, created_at: createdAt, tags: [['p', recipientPubkey]] },
    ek,
  )
}

describe('ephemeralWrap — round trip', () => {
  it('wrappa e ri-apre un offer preservando mittente e contenuto', async () => {
    const wrap = await createEphemeralWrap(offerTemplate(), BOB, 'generated')
    const inner = await unwrapEphemeral(wrap, 'generated')
    expect(inner.kind).toBe(KIND_CALL_OFFER)
    expect(inner.pubkey).toBe(ALICE)
    expect(inner.content).toBe(SDP)
  })

  it('il wrap è kind 21059 con un solo tag "p" e nessun expiration', async () => {
    const wrap = await createEphemeralWrap(offerTemplate(), BOB, 'generated')
    expect(wrap.kind).toBe(EPHEMERAL_WRAP_KIND)
    expect(wrap.tags).toEqual([['p', BOB]])
    expect(wrap.tags.find((t) => t[0] === 'expiration')).toBeUndefined()
  })

  it('created_at del wrap è adesso: la randomizzazione NIP-59 lo farebbe scartare dal filtro since', async () => {
    const wrap = await createEphemeralWrap(offerTemplate(), BOB, 'generated')
    expect(Math.abs(wrap.created_at - nowSec())).toBeLessThanOrEqual(2)
  })

  it('usa una chiave effimera diversa a ogni evento e non espone il mittente', async () => {
    const a = await createEphemeralWrap(offerTemplate(), BOB, 'generated')
    const b = await createEphemeralWrap(offerTemplate(), BOB, 'generated')
    expect(a.pubkey).not.toBe(b.pubkey)
    expect(a.pubkey).not.toBe(ALICE)
    expect(JSON.stringify(a)).not.toContain(ALICE)
  })

  it('l\'SDP non è leggibile senza la chiave del destinatario', async () => {
    const wrap = await createEphemeralWrap(offerTemplate(), BOB, 'generated')
    expect(wrap.content).not.toContain('v=0')
    const estraneo = generateSecretKey()
    expect(() =>
      decrypt(wrap.content, getConversationKey(estraneo, wrap.pubkey)),
    ).toThrow()
  })
})

describe('ephemeralWrap — wrap da rifiutare', () => {
  it('kind del wrap diverso da 21059', async () => {
    const wrap = await createEphemeralWrap(offerTemplate(), BOB, 'generated')
    await expect(unwrapEphemeral({ ...wrap, kind: 1059 }, 'generated')).rejects.toThrow()
  })

  it('wrap oltre il cap di dimensione (rifiutato prima di decifrare)', async () => {
    const wrap = await createEphemeralWrap(offerTemplate(), BOB, 'generated')
    const gonfio = { ...wrap, content: 'a'.repeat(MAX_WRAP_BYTES + 1) }
    await expect(unwrapEphemeral(gonfio, 'generated')).rejects.toThrow(/byte/)
  })

  it('contenuto decifrato che non è JSON', async () => {
    const ek = generateSecretKey()
    const wrap = finalizeEvent(
      {
        kind: EPHEMERAL_WRAP_KIND,
        content: encrypt('non sono json', getConversationKey(ek, BOB)),
        created_at: nowSec(),
        tags: [['p', BOB]],
      },
      ek,
    )
    await expect(unwrapEphemeral(wrap, 'generated')).rejects.toThrow(/JSON/)
  })

  it('evento interno di un kind che non è signaling', async () => {
    const inner = finalizeEvent(
      { kind: 14, content: 'ciao', created_at: nowSec(), tags: [['p', BOB]] },
      k.alice!,
    )
    await expect(unwrapEphemeral(wrapRaw(inner), 'generated')).rejects.toThrow(/signaling/)
  })
})

describe('ephemeralWrap — integrità dell\'evento interno', () => {
  it('RIFIUTA un evento riscritto che conserva id e firma originali', async () => {
    // Questo è l'attacco che rende obbligatoria la verifica completa: senza il
    // seal di NIP-59, chi intercetta un evento firmato da Alice può cambiarne il
    // contenuto tenendo id e sig, e re-wrapparlo con una chiave effimera propria.
    const originale = finalizeEvent(offerTemplate(), k.alice!)
    const falsificato = { ...originale, content: 'v=0\r\ns=SDP DELL\'ATTACCANTE\r\n' }
    await expect(unwrapEphemeral(wrapRaw(falsificato), 'generated')).rejects.toThrow(/id o firma/)
  })

  it('RIFIUTA un evento con tag riscritti (call-id sostituito)', async () => {
    const originale = finalizeEvent(offerTemplate(), k.alice!)
    const falsificato = {
      ...originale,
      tags: originale.tags.map((t) => (t[0] === 'call-id' ? ['call-id', 'altra-chiamata'] : t)),
    }
    await expect(unwrapEphemeral(wrapRaw(falsificato), 'generated')).rejects.toThrow(/id o firma/)
  })

  it('RIFIUTA un evento con firma di un\'altra chiave', async () => {
    const mallory = generateSecretKey()
    const inner = finalizeEvent(offerTemplate(), mallory)
    // Rivendica di essere Alice ma la firma è di Mallory → id ricalcolato diverso.
    await expect(
      unwrapEphemeral(wrapRaw({ ...inner, pubkey: ALICE }), 'generated'),
    ).rejects.toThrow(/id o firma/)
  })
})

describe('ephemeralWrap — finestra temporale dell\'evento interno', () => {
  const innerAt = (created_at: number) =>
    finalizeEvent({ ...buildHangup({ callId: CALL_ID, recipientPubkey: BOB }), created_at }, k.alice!)

  it('accetta un evento appena dentro la finestra', async () => {
    const inner = innerAt(nowSec() - (SIGNAL_MAX_AGE_SEC - 5))
    await expect(unwrapEphemeral(wrapRaw(inner), 'generated')).resolves.toBeTruthy()
  })

  it('RIFIUTA un offer vecchio: gli ephemeral non si recuperano, o è un replay o è l\'orologio', async () => {
    const inner = innerAt(nowSec() - (SIGNAL_MAX_AGE_SEC + 10))
    await expect(unwrapEphemeral(wrapRaw(inner), 'generated')).rejects.toThrow(/vecchio/)
  })

  it('RIFIUTA un evento datato nel futuro', async () => {
    const inner = innerAt(nowSec() + SIGNAL_MAX_AGE_SEC + 10)
    await expect(unwrapEphemeral(wrapRaw(inner), 'generated')).rejects.toThrow(/futuro/)
  })

  it('tollera un WRAP datato all\'indietro se l\'interno è fresco (interop NIP-59)', async () => {
    // Un client che applica la randomizzazione NIP-59 al wrap resta compatibile:
    // la validità si misura sull'evento interno, non sull'involucro.
    const inner = finalizeEvent(buildHangup({ callId: CALL_ID, recipientPubkey: BOB }), k.alice!)
    const wrap = wrapRaw(inner, BOB, nowSec() - 37 * 3600)
    await expect(unwrapEphemeral(wrap, 'generated')).resolves.toBeTruthy()
  })
})
