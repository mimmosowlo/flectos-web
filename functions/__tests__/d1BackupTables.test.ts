import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'

describe('CF-06 — d1-backup / d1-restore table guardrails', () => {
  it('d1-backup.mjs TABELLE_ATTESE matches all active tables from migrations/*.sql', () => {
    const h = sqliteD1()
    try {
      const dir = new URL('../../migrations/', import.meta.url)
      for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
        h.sqlite.exec(readFileSync(new URL(f, dir), 'utf8'))
      }
      const actual = h.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all()
        .map((r) => String(r.name))

      const scriptSrc = readFileSync(new URL('../../scripts/d1-backup.mjs', import.meta.url), 'utf8')
      const block = /const TABELLE_ATTESE = \[([\s\S]*?)\]/.exec(scriptSrc)?.[1]
      expect(block).toBeTruthy()
      const listed = [...block!.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()

      expect(listed).toEqual(actual)
      expect(listed).toHaveLength(19)
    } finally {
      h.sqlite.close()
    }
  })

  it('d1-restore.mjs validates SQL identifiers before interpolation', () => {
    const restoreSrc = readFileSync(new URL('../../scripts/d1-restore.mjs', import.meta.url), 'utf8')
    expect(restoreSrc).toContain('/^[a-z_][a-z0-9_]*$/i.test(tabella)')
  })
})
