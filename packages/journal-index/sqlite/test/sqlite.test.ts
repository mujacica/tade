import { existsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { journalIndexConformance, row } from '@tade/journal-index-core/conformance'
import { expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { openSqliteIndex } from '../src/index.ts'

const paths = new WeakMap<object, string>()

interface Db {
  prepare(sql: string): { all(): unknown[] }
  exec(sql: string): void
  close(): void
}
const Database = createRequire(import.meta.url)('better-sqlite3') as new (
  path: string,
  opts?: { readonly: boolean },
) => Db

journalIndexConformance(
  'sqlite',
  async () => {
    const path = join(tmp('tade-index-'), 'journal.db')
    const index = openSqliteIndex({ path })
    paths.set(index, path)
    return index
  },
  {
    reopen: async (index) => {
      const path = paths.get(index)!
      await index.close()
      return openSqliteIndex({ path })
    },
  },
)

it('keeps no line in the database, only where it is', async () => {
  const path = join(tmp('tade-index-'), 'journal.db')
  const index = openSqliteIndex({ path })
  await index.append([row(1, { task: 'pay/fix', for: 'u_1' })])
  await index.close()
  const db = new Database(path, { readonly: true })
  const columns = (db.prepare('PRAGMA table_info(rows)').all() as Array<{ name: string }>).map(
    (one) => one.name,
  )
  db.close()
  expect(columns).not.toContain('json')
  expect(columns).toEqual(
    expect.arrayContaining(['actor', 'for_', 'project', 'task', 'seg', 'off', 'len']),
  )
})

it('a database written in another shape is emptied rather than read wrong', async () => {
  const path = join(tmp('tade-index-'), 'journal.db')
  const old = new Database(path)
  old.exec('CREATE TABLE rows (origin TEXT, seq INTEGER, json TEXT); PRAGMA user_version = 99;')
  old.close()
  const index = openSqliteIndex({ path })
  expect(await index.last()).toBe(0)
  await index.append([row(4)])
  expect(await index.last()).toBe(4)
  await index.close()
})

it('a file that is not a database is refused, for the journal to delete and rebuild', () => {
  const path = join(tmp('tade-index-'), 'journal.db')
  writeFileSync(path, 'this is not a database, it is a sentence')
  expect(() => openSqliteIndex({ path })).toThrow()
  expect(existsSync(path)).toBe(true)
})
