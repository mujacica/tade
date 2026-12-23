import { existsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { batchOf, said, saidIndexConformance } from '@tade/journal-index-core/said-conformance'
import { expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ftsQuery, openSqliteSaidIndex } from '../src/index.ts'

const paths = new WeakMap<object, string>()

interface Db {
  prepare(sql: string): { all(): unknown[] }
  exec(sql: string): void
  close(): void
}
const Database = createRequire(import.meta.url)('better-sqlite3') as new (path: string) => Db

saidIndexConformance(
  'sqlite',
  async () => {
    const path = join(tmp('tade-said-'), 'said.db')
    const index = openSqliteSaidIndex({ path })
    paths.set(index, path)
    return index
  },
  {
    reopen: async (index) => {
      const path = paths.get(index)!
      await index.close()
      return openSqliteSaidIndex({ path })
    },
  },
)

it('asks FTS5 for each word as a quoted phrase, its last word a prefix, and nothing it could read as syntax', () => {
  expect(ftsQuery(['refresh-tok', 'NEAR', '"x" OR y*'])).toBe(
    '"refresh tok"* AND "near"* AND "x or y"*',
  )
  expect(ftsQuery(['--', ''])).toBeNull()
})

it('a database written in another shape is emptied rather than read wrong', async () => {
  const path = join(tmp('tade-said-'), 'said.db')
  const old = new Database(path)
  old.exec('CREATE TABLE said (text TEXT); PRAGMA user_version = 99;')
  old.close()
  const index = openSqliteSaidIndex({ path })
  expect(await index.search({ words: ['x'], limit: 1 })).toEqual([])
  await index.put(batchOf([said(1, 'shape two words')]))
  expect((await index.search({ words: ['shape'], limit: 1 })).map((one) => one.n)).toEqual([1])
  await index.close()
})

it('a file that is not a database is refused, for its caller to delete and read again', () => {
  const path = join(tmp('tade-said-'), 'said.db')
  writeFileSync(path, 'this is not a database, it is a sentence')
  expect(() => openSqliteSaidIndex({ path })).toThrow()
  expect(existsSync(path)).toBe(true)
})

it('takes a replaced text out of the full-text index, so the old words find nothing', async () => {
  const path = join(tmp('tade-said-'), 'said.db')
  const index = openSqliteSaidIndex({ path })
  await index.put(batchOf([said(1, 'alpha words')]))
  await index.put(batchOf([said(1, 'beta words')]))
  await index.close()
  const db = new Database(path)
  // The full-text index agrees with its table: a stale row would fail this check.
  db.exec("INSERT INTO said_words (said_words) VALUES ('integrity-check')")
  expect(db.prepare("SELECT rowid FROM said_words WHERE said_words MATCH 'alpha'").all()).toEqual(
    [],
  )
  db.close()
})
