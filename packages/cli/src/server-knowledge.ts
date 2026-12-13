import { join } from 'node:path'
import { type DraftTier, drafterFromLend } from '@tade/answers'
import type { Config } from '@tade/core'
import { projectDir } from '@tade/core/home'
import { findSecret } from '@tade/core/secrets'
import { knowledgeExtension } from '@tade/extension-knowledge'
import type { TadeExtension } from '@tade/extensions-core'
import type { Judge } from '@tade/judges-core'
import { type Database, openKnowledgeDb } from '@tade/knowledge'
import type { Server } from '@tade/server'
import { userDir } from '@tade/server/home'
import { makeJudge } from '@tade/workbench/judges'

// The knowledge extension, handed what only the server has (design §5): its
// knowledge index in its home (`knowledge.db`, derived and deletable), its
// notes, Jev by the same key and setting the jev extension reads, and a way to
// a model borrowed from this machine's node — the same lend the orchestrator
// runs on, so every draft goes through the egress proxy, which holds the key,
// enforces the budget and writes the `usage` line the spend folds read.

/** The harness whose route an answer's draft borrows: the Messages API, Anthropic's or OpenRouter's. */
const DRAFTS_ON = 'claude'

export function serverKnowledge(opts: {
  server: Server
  user: string
  config: Config
  env?: Readonly<Record<string, string | undefined>>
}): { extension: TadeExtension; close(): void } {
  const { server, user, config } = opts
  const env = opts.env ?? process.env
  let db: Database | null = null
  const jev = (config.extensions as Record<string, Record<string, unknown> | undefined>).jev
  const extension = knowledgeExtension({
    db: () => {
      db ??= openKnowledgeDb(join(server.home, 'knowledge.db'))
      return db
    },
    drafter: async (models: Partial<Record<DraftTier, string>>) => {
      const lent = await server.lending.borrow(DRAFTS_ON)
      if (typeof lent === 'string') return lent
      return drafterFromLend(lent.env, { models })
    },
    judge: (): Judge | null => {
      const name = typeof jev?.judge === 'string' && jev.judge !== '' ? jev.judge : 'jev'
      const variable =
        typeof jev?.key_env === 'string' && jev.key_env !== '' ? jev.key_env : 'TYPESAFE_API_KEY'
      const key = findSecret({ settings: jev, key: 'key', env, variables: [variable] })
      if (!key) return null
      return makeJudge(name, {
        key: key.value,
        ...(typeof jev?.url === 'string' ? { url: jev.url } : {}),
        ...(typeof jev?.model === 'string' ? { model: jev.model } : {}),
      })
    },
    user: () => user,
    notes: server.notes,
    answersFile: (who) => join(userDir(server.home, who), 'answers.jsonl'),
    projectDir: (project) => projectDir(server.home, project),
  })
  return {
    extension,
    close: () => {
      db?.close()
      db = null
    },
  }
}
