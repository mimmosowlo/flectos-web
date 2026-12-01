// Il pool di Flectos rigetta quando un relay e' irraggiungibile (vedi pool.ts).
// Prova con la VERA SimplePool di nostr-tools contro una porta chiusa.

import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { SimplePool as SimplePoolBase, finalizeEvent, generateSecretKey } from 'nostr-tools'
import { SimplePool, eFallimentoDiConnessione } from '../pool'

const RELAY_MORTO = 'ws://127.0.0.1:9/'
const evento = () => finalizeEvent(
  { kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'x' }, generateSecretKey(),
)

describe('SimplePool di Flectos', () => {
  it('un relay irraggiungibile e\' un RIFIUTO, non una consegna', async () => {
    const pool = new SimplePool()
    await expect(Promise.any(pool.publish([RELAY_MORTO], evento()))).rejects.toBeInstanceOf(AggregateError)
    pool.destroy()
  })

  it('documenta il comportamento della libreria che questo strato corregge', async () => {
    const pool = new SimplePoolBase()
    const esito = await Promise.allSettled(pool.publish([RELAY_MORTO], evento()))
    pool.destroy()
    // Con nostr-tools < 2.25 la promessa RISOLVE con "connection failure: ...".
    // Quando la libreria verra' aggiornata questo test diventera' rosso: e' il
    // segnale che pool.ts non serve piu' e si puo' togliere.
    expect(esito[0].status).toBe('fulfilled')
    expect(eFallimentoDiConnessione((esito[0] as PromiseFulfilledResult<string>).value)).toBe(true)
  })

  it('nessuno importa SimplePool direttamente da nostr-tools', () => {
    const colpevoli: string[] = []
    const visita = (dir: string) => {
      for (const nome of readdirSync(dir)) {
        const p = join(dir, nome)
        if (statSync(p).isDirectory()) { if (nome !== '__tests__') visita(p); continue }
        if (!/\.(ts|tsx)$/.test(nome) || p.endsWith(join('nostr', 'pool.ts'))) continue
        const src = readFileSync(p, 'utf8')
        if (/import\s*\{[^}]*\bSimplePool\b[^}]*\}\s*from\s*'nostr-tools'/.test(src)) colpevoli.push(p)
      }
    }
    visita('src')
    expect(colpevoli).toEqual([])
  })
})
