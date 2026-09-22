// FL-31: la firma NIP-46 con il legame alla richiesta, provata con un bunker finto.
//
// Questa è la parte behaviorale del fix: `firmaLegata` è il punto in cui la
// risposta di un signer di terzi viene accettata o respinta. Si prova con un
// bunker finto (niente relay, niente cifratura) perché la proprietà in gioco è
// "cosa accettiamo", non "come arriva".
//
// Pre-fix questo file non compila: `firmaLegata` non esisteva, e il signer
// restituiva la risposta senza confrontarla con niente.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import type { Event, EventTemplate } from 'nostr-tools'
import { firmaLegata } from '../remoteSigner'

const SK = generateSecretKey()
const PK = getPublicKey(SK)

const TEMPLATE: EventTemplate = {
  kind: 1,
  content: 'ciao',
  created_at: 1_700_000_000,
  tags: [['p', 'b'.repeat(64)]],
}

/** Un bunker finto che risponde con quello che decidiamo noi. */
function bunker(risposta: Event | (() => Promise<Event>), pubkey = PK) {
  return {
    getPublicKey: async () => pubkey,
    signEvent: async () => (typeof risposta === 'function' ? risposta() : risposta),
  } as unknown as Parameters<typeof firmaLegata>[0]
}

describe('firmaLegata accetta una risposta corrispondente', () => {
  it('evento identico alla richiesta', async () => {
    const ev = await firmaLegata(bunker(finalizeEvent(TEMPLATE, SK)), TEMPLATE)
    expect(ev.content).toBe('ciao')
    expect(ev.pubkey).toBe(PK)
  })

  it('con `created_at` riscritto dal signer: è il caso normale', async () => {
    const riscritto = finalizeEvent({ ...TEMPLATE, created_at: TEMPLATE.created_at + 5 }, SK)
    await expect(firmaLegata(bunker(riscritto), TEMPLATE)).resolves.toBeTruthy()
  })

  it('con un tag in più aggiunto dal signer', async () => {
    const conTag = finalizeEvent({ ...TEMPLATE, tags: [...TEMPLATE.tags, ['client', 'amber']] }, SK)
    await expect(firmaLegata(bunker(conTag), TEMPLATE)).resolves.toBeTruthy()
  })
})

describe('firmaLegata rifiuta una risposta che non è quella richiesta', () => {
  it('evento firmato da un\'altra chiave', async () => {
    const altro = finalizeEvent(TEMPLATE, generateSecretKey())
    await expect(firmaLegata(bunker(altro), TEMPLATE)).rejects.toThrow(/pubkey/)
  })

  it('kind diverso', async () => {
    const altroKind = finalizeEvent({ ...TEMPLATE, kind: 30078 }, SK)
    await expect(firmaLegata(bunker(altroKind), TEMPLATE)).rejects.toThrow(/kind/)
  })

  it('content diverso', async () => {
    const altroContent = finalizeEvent({ ...TEMPLATE, content: 'un altro messaggio' }, SK)
    await expect(firmaLegata(bunker(altroContent), TEMPLATE)).rejects.toThrow(/content/)
  })

  it('tag richiesto mancante', async () => {
    const senzaTag = finalizeEvent({ ...TEMPLATE, tags: [] }, SK)
    await expect(firmaLegata(bunker(senzaTag), TEMPLATE)).rejects.toThrow(/tag/)
  })

  it('l\'errore è tradotto e nomina il controllo fallito', async () => {
    // Il messaggio passa da `t()`: il motivo del rifiuto resta come campo, per un
    // bug report, ma la frase la sceglie il dizionario.
    const altroKind = finalizeEvent({ ...TEMPLATE, kind: 7 }, SK)
    const e = await firmaLegata(bunker(altroKind), TEMPLATE).catch((x: Error) => x)
    expect((e as Error).message).toContain('kind')
    expect((e as Error).message).not.toContain('auth.error.')
  })
})

describe('il signer reale passa da `firmaLegata` (sorgente)', () => {
  it('`signEvent` non restituisce la risposta grezza', () => {
    const src = readFileSync('src/lib/nostr/remoteSigner.ts', 'utf8')
    // Pre-fix: `signEvent: (t) => withRecovery('sign_event', (b) => b.signEvent(t))`,
    // senza alcun confronto fra l'evento ricevuto e quello richiesto.
    expect(src).toContain('firmaLegata(b, template)')
    expect(src).not.toMatch(/withRecovery\('sign_event',\s*\(b\)\s*=>\s*b\.signEvent\(/)
  })
})
