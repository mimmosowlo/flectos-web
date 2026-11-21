import { DatabaseSync } from 'node:sqlite'

/** Executes production SQL (including triggers) rather than matching query text. */
export function sqliteD1(sqlite = new DatabaseSync(':memory:')) {
  const db = {
    async batch(statements: { _execute: () => unknown }[]) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map(statement => statement._execute())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
    prepare(sql: string) {
      const bound = (args: unknown[]) => {
        const params = args as (string | number | null)[]
        const execute = () => {
          const statement = sqlite.prepare(sql)
          if (statement.columns().length) return { success: true, results: statement.all(...params), meta: { changes: 0 } }
          return { success: true, results: [], meta: { changes: Number(statement.run(...params).changes) } }
        }
        return {
          _execute: execute,
          async first() { return sqlite.prepare(sql).get(...params) ?? null },
          async all() { return { results: sqlite.prepare(sql).all(...params) } },
          async run() { return { success: true, meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } } },
        }
      }
      return { ...bound([]), bind: (...args: unknown[]) => bound(args) }
    },
  } as unknown as D1Database
  return { sqlite, db }
}
