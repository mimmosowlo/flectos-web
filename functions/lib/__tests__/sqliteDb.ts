import { DatabaseSync } from 'node:sqlite'

/** Executes production SQL (including triggers) rather than matching query text. */
export function sqliteD1(sqlite = new DatabaseSync(':memory:')) {
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const params = args as (string | number | null)[]
          return {
            async first() { return sqlite.prepare(sql).get(...params) ?? null },
            async all() { return { results: sqlite.prepare(sql).all(...params) } },
            async run() { return { success: true, meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } } },
          }
        },
      }
    },
  } as unknown as D1Database
  return { sqlite, db }
}
