import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type DraftTier, drafterFromLend } from '@tade/answers'
import { appsKept, type Config, extensionEnabled, OutsideDoor, runProgram } from '@tade/core'
import { expandHome, projectDir } from '@tade/core/home'
import { NOTION_CONNECTION } from '@tade/core/notion-connection'
import { findSecret } from '@tade/core/secrets'
import { knowledgeExtension } from '@tade/extension-knowledge'
import type { Finding, TadeExtension } from '@tade/extensions-core'
import type { Judge } from '@tade/judges-core'
import {
  type Database,
  isRepoName,
  openKnowledgeDb,
  type RemoteCredentials,
  type SyncPorts,
  syncOnce,
} from '@tade/knowledge'
import type { Server } from '@tade/server'
import { userDir } from '@tade/server/home'
import { readableFor, rightsKept } from '@tade/server/knowledge-access'
import { KnowledgeKeeping } from '@tade/server/knowledge-keeping'
import {
  syncApplier,
  syncDesired,
  syncProposals,
  syncRights,
  syncWho,
} from '@tade/server/knowledge-sync'
import { forgeAt, forgeOnHost } from '@tade/status'
import { makeJudge } from '@tade/workbench/judges'

// The knowledge extension, handed what only the server has (design §5): its
// knowledge index in its home (`knowledge.db`, derived and deletable), its
// notes, Jev by the same key and setting the jev extension reads, and a way to
// a model borrowed from this machine's node — the same lend the orchestrator
// runs on, so every draft goes through the egress proxy, which holds the key,
// enforces the budget and writes the `usage` line the spend folds read.

/** A forge, as `@tade/status` makes one. */
type Forge = NonNullable<ReturnType<typeof forgeOnHost>>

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

/** How often the sync with `sync_repo` runs at most (design §6.5: a poll every five minutes). */
export const SYNC_EVERY_MS = 5 * 60_000

/**
 * The forge's half of a sync with `repo`: whether it is private, the pull
 * request for the server's side of a conflict, and a draft's check as a mark
 * on its commit — asked of the forge, so as its GitHub App wherever it is
 * installed, as every other read and write of the server's is.
 */
export function syncForgeOf(repo: string, github: Forge | null) {
  return {
    // No forge here serves github.com: nobody can say, so the sync waits.
    isPrivate: async (): Promise<boolean | null> => (github ? github.isPrivate(repo) : null),
    openPullRequest: async (a: { branch: string; title: string; body: string }) => {
      if (!github)
        throw new Error('no forge here serves github.com, so the pull request could not be opened')
      await github.open({
        repo,
        head: a.branch,
        base: 'main',
        title: a.title,
        body: a.body,
        draft: false,
      })
    },
    postStatus: async (a: { commit: string; ok: boolean; description: string }) => {
      if (!github)
        throw new Error('no forge here serves github.com, so the commit could not be marked')
      await github.markCommit(repo, a.commit, {
        name: 'tade/sync',
        ok: a.ok,
        description: a.description,
      })
    },
  }
}

/**
 * What a repository's git is handed by its forge's App, where one is connected
 * for its host: null otherwise, and git reaches it as this machine would.
 */
export function remoteCredentials(
  forge: Forge | null,
  repo: string,
  app: boolean,
): RemoteCredentials {
  if (!forge || !app || !forge.capabilities.apps) return {}
  return { fetch: () => forge.appFetch(repo), push: () => forge.appPush(repo) }
}

/**
 * Whether `notion_save` could save an answer now, so *Save to Notion* is
 * offered under one (design §5.4 step 6): Notion not turned off, and its
 * connection's token there — the environment first, as everywhere.
 */
export function notionReady(
  config: Config,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  const notion = (config.extensions as Record<string, Record<string, unknown> | undefined>)[
    NOTION_CONNECTION.extension
  ]
  return (
    extensionEnabled(notion, 'built-in') &&
    findSecret({
      settings: notion,
      key: NOTION_CONNECTION.key,
      env,
      variables: NOTION_CONNECTION.env,
    }) !== null
  )
}

export function serverKnowledge(opts: {
  server: Server
  user: string
  config: Config
  env?: Readonly<Record<string, string | undefined>>
  /** How the forges reach their APIs: the platform's, but for a test standing in for GitHub. */
  fetch?: typeof fetch
}): { extension: TadeExtension; close(): void } {
  const { server, user, config } = opts
  const env = opts.env ?? process.env
  // Whether an answer's draft, and the judge that reads it, may be sent what is in it.
  const door = new OutsideDoor({ home: server.home })
  let db: Database | null = null
  // What a user of a team's server may read (design §13.1): the forge asked as
  // the App about their linked account, kept a while, and which of the
  // server's projects each repository is checked out as, read off their remotes.
  const apps = appsKept(config.extensions, env)
  const reach = { exec, env, apps, ...(opts.fetch ? { fetch: opts.fetch } : {}) }
  const github = forgeOnHost('github.com', reach)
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
      const place = await forgeAt(expandHome(project.root), reach)
      if ('problem' in place) continue
      const key = place.repo.toLowerCase()
      of.set(key, [...(of.get(key) ?? []), name])
    }
    places = { at: Date.now(), of }
    return of
  }
  const jev = (config.extensions as Record<string, Record<string, unknown> | undefined>).jev
  const openDb = () => {
    db ??= openKnowledgeDb(join(server.home, 'knowledge.db'))
    return db
  }
  // Mirrors, the graph and pages (design §5.2, §8.3), and the sync (§6.5): the
  // server's, so kept by the owner's Tade alone — one writer of knowledge.git.
  const keeping =
    user === server.owner
      ? new KnowledgeKeeping({ home: server.home, db: openDb, notes: server.notes })
      : null
  let syncedAt = 0
  const stateFile = join(server.home, 'knowledge-sync-state.json')
  const sync = async (repo: string, now: number): Promise<{ found: Finding[]; said?: string }> => {
    if (!keeping || now - syncedAt < SYNC_EVERY_MS) return { found: [] }
    syncedAt = now
    const pages = await keeping.pages()
    await pages.setRemote(
      `https://github.com/${repo}.git`,
      remoteCredentials(
        github,
        repo,
        apps.some((one) => one.host === 'github.com'),
      ),
    )
    const forge = syncForgeOf(repo, github)
    const ports: SyncPorts = {
      repo: pages,
      state: {
        load: async () => {
          try {
            return await readFile(stateFile, 'utf8')
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
            throw err
          }
        },
        save: (text) => writeFile(stateFile, text, { mode: 0o600 }),
      },
      isPrivate: forge.isPrivate,
      who: async (author) => syncWho(server.users, server.team.mode, author),
      rights: syncRights(
        () => server.users,
        () => server.team.mode,
      ),
      apply: syncApplier({ home: server.home, notes: server.notes, forge, now: () => Date.now() }),
      desired: () => syncDesired({ home: server.home, notes: server.notes, people: server.users }),
      now: () => Date.now(),
    }
    const report = await syncOnce(ports)
    // Every edit that became a proposal is told once (a finding's key is never offered twice).
    const found: Finding[] = (await syncProposals(server.home)).map((one) => ({
      key: `sync:${one.key}`,
      title: `An edit to ${one.path} on GitHub was not taken in: ${one.why}`,
      detail: `In ${repo} at ${one.commit.slice(0, 7)}, by ${one.by ?? 'somebody nobody here is linked to'}. It is a proposal: say what of it is true as a note, or leave it.`,
    }))
    if (
      report.outcome === 'stopped' ||
      report.outcome === 'waited' ||
      report.outcome === 'rejected'
    )
      return { found, said: `the sync with ${repo} ${report.outcome}: ${report.why ?? ''}` }
    return { found }
  }
  const indexedRepos = () =>
    (openDb().prepare('SELECT DISTINCT repo FROM indexed').all() as { repo: string }[]).map(
      (row) => row.repo,
    )
  const extension = knowledgeExtension({
    db: openDb,
    drafter: async (models: Partial<Record<DraftTier, string>>) => {
      const lent = await server.lending.borrow(DRAFTS_ON)
      if (typeof lent === 'string') return lent
      return drafterFromLend(lent.env, door, {
        models,
        called: `this server’s ${lent.route} key`,
      })
    },
    judge: (): Judge | null => {
      const name = typeof jev?.judge === 'string' && jev.judge !== '' ? jev.judge : 'jev'
      const variable =
        typeof jev?.key_env === 'string' && jev.key_env !== '' ? jev.key_env : 'TYPESAFE_API_KEY'
      const key = findSecret({ settings: jev, key: 'key', env, variables: [variable] })
      if (!key) return null
      return makeJudge(
        name,
        {
          key: key.value,
          ...(typeof jev?.url === 'string' ? { url: jev.url } : {}),
          ...(typeof jev?.model === 'string' ? { model: jev.model } : {}),
        },
        door,
      )
    },
    projectsIn: async (repos) => {
      const of = await projectsOf()
      const found = repos.map((repo) => of.get(repo.toLowerCase()) ?? [])
      return {
        projects: [...new Set(found.flat())],
        every: found.some((one) => one.length === 0),
      }
    },
    user: () => user,
    notion: () => notionReady(config, env),
    readable: async (asker) => {
      if (server.team.mode !== 'team' || asker === server.owner) return null
      const indexed = indexedRepos()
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
    repos: async () => {
      const of = await projectsOf()
      return indexedRepos().map((repo) => ({ repo, projects: of.get(repo.toLowerCase()) ?? [] }))
    },
    notes: server.notes,
    ...(keeping
      ? {
          keep: async (project, look) => {
            const place = await forgeAt(expandHome(project.root), reach)
            if ('problem' in place) return { found: [], said: place.problem }
            if (look.pushed) keeping.pushed(place.repo)
            const fetchAs = remoteCredentials(
              place.forge,
              place.repo,
              apps.some((one) => one.host === place.host),
            ).fetch
            const kept = await keeping.keep(
              {
                project: project.name,
                repo: place.repo,
                url: place.remote,
                // As the App over https wherever it is installed, whatever the remote's own address.
                ...(fetchAs
                  ? {
                      reach: async () => {
                        const credential = await fetchAs()
                        return credential
                          ? { url: `https://${place.host}/${place.repo}.git`, credential }
                          : null
                      },
                    }
                  : {}),
              },
              look.now,
            )
            const target =
              typeof look.settings.sync_repo === 'string' ? look.settings.sync_repo.trim() : ''
            if (target !== '' && !isRepoName(target))
              return {
                found: [],
                said: `sync_repo "${target}" is not a repository (owner/name), so nothing is synced`,
              }
            const synced = target === '' ? { found: [] } : await sync(target, look.now)
            const said =
              synced.said ??
              (kept.fetched && kept.sha === null
                ? `nothing is pushed to ${place.repo} yet`
                : undefined)
            return { found: synced.found, ...(said !== undefined ? { said } : {}) }
          },
        }
      : {}),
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
