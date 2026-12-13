import { join } from 'node:path'
import { type DraftTier, drafterFromLend } from '@tade/answers'
import { appsKept, type Config, runProgram } from '@tade/core'
import { expandHome, projectDir } from '@tade/core/home'
import { findSecret } from '@tade/core/secrets'
import { knowledgeExtension } from '@tade/extension-knowledge'
import type { TadeExtension } from '@tade/extensions-core'
import type { Judge } from '@tade/judges-core'
import { type Database, openKnowledgeDb } from '@tade/knowledge'
import type { Server } from '@tade/server'
import { userDir } from '@tade/server/home'
import { readableFor, rightsKept } from '@tade/server/knowledge-access'
import { forgeAt, forgeOnHost } from '@tade/status'
import { makeJudge } from '@tade/workbench/judges'

// The knowledge extension, handed what only the server has (design §5): its
// knowledge index in its home (`knowledge.db`, derived and deletable), its
// notes, Jev by the same key and setting the jev extension reads, and a way to
// a model borrowed from this machine's node — the same lend the orchestrator
// runs on, so every draft goes through the egress proxy, which holds the key,
// enforces the budget and writes the `usage` line the spend folds read.

/** The harness whose route an answer's draft borrows: the Messages API, Anthropic's or OpenRouter's. */
const DRAFTS_ON = 'claude'

/** What a forge is handed to run `git` and `gh` with: never throws. */
async function exec(
  command: string,
  args: readonly string[],
  options: { cwd?: string; timeoutMs?: number } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const ran = await runProgram(command, args, {
    ...(options.cwd ? { cwd: options.cwd } : {}),
    timeoutMs: options.timeoutMs ?? 30_000,
  })
  return { code: ran.code, stdout: ran.stdout, stderr: ran.stderr }
}

/** How long which project a checkout's repository is, is kept before it is read again. */
const PLACES_MS = 10 * 60_000

export function serverKnowledge(opts: {
  server: Server
  user: string
  config: Config
  env?: Readonly<Record<string, string | undefined>>
}): { extension: TadeExtension; close(): void } {
  const { server, user, config } = opts
  const env = opts.env ?? process.env
  let db: Database | null = null
  // What a user of a team's server may read (design §13.1): the forge asked as
  // the App about their linked account, kept a while, and which of the
  // server's projects each repository is checked out as, read off their remotes.
  const apps = appsKept(config.extensions, env)
  const github = forgeOnHost('github.com', { exec, env, apps })
  const rights = rightsKept(async (repo, login) =>
    github
      ? github.rights(repo, login)
      : { kind: 'cannot tell', said: 'no forge here serves github.com' },
  )
  let places: { at: number; of: Map<string, string[]> } | null = null
  const projectsOf = async (): Promise<Map<string, string[]>> => {
    if (places && Date.now() - places.at < PLACES_MS) return places.of
    const of = new Map<string, string[]>()
    for (const [name, project] of Object.entries(config.projects)) {
      if (!project.root) continue
      const place = await forgeAt(expandHome(project.root), { exec, env, apps })
      if ('problem' in place) continue
      const key = place.repo.toLowerCase()
      of.set(key, [...(of.get(key) ?? []), name])
    }
    places = { at: Date.now(), of }
    return of
  }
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
    readable: async (asker) => {
      if (server.team.mode !== 'team' || asker === server.owner) return null
      db ??= openKnowledgeDb(join(server.home, 'knowledge.db'))
      const indexed = (
        db.prepare('SELECT DISTINCT repo FROM indexed').all() as { repo: string }[]
      ).map((row) => row.repo)
      const of = await projectsOf()
      return readableFor({
        people: server.users,
        mode: server.team.mode,
        owner: server.owner,
        user: asker,
        repos: indexed.map((repo) => ({ repo, projects: of.get(repo.toLowerCase()) ?? [] })),
        rights,
      })
    },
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
