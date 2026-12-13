import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gitEnv, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { KnowledgeRepo } from '../src/repo.ts'
import { type Applier, type DraftAsk, type SyncPorts, syncOnce } from '../src/sync.ts'
import {
  type NoteTarget,
  notesPath,
  parseNotesFile,
  placeOf,
  readState,
  renderNotesFile,
} from '../src/sync-plan.ts'

// The sync against a real remote: a bare repository standing where GitHub
// would, and a clone of it where a person edits. Nothing here mocks git.

const AMIR = { name: 'Amir', email: 'amir@example.com' }

interface World {
  remote: string
  repo: KnowledgeRepo
  /** What the server holds, apart from its pages. */
  notes: Map<string, string[]>
  personas: Map<string, string>
  calls: string[]
  statuses: Array<{ commit: string; ok: boolean }>
  proposals: string[]
  pullRequests: string[]
  publishOk: boolean
  isPrivate: boolean | null
  stateText: string | null
  /** Runs inside the next `desired()` after the first: somebody pushing while the server works. */
  midway: (() => void) | null
  clock: number
  ports: SyncPorts
  /** A person, editing a clone of the remote. */
  edit(
    files: Record<string, string>,
    message: string,
    opts?: { branch?: string; who?: typeof AMIR },
  ): string
  /** The remote's file on a branch. */
  show(path: string, branch?: string): string | null
  remoteLog(): string[]
}

async function world(): Promise<World> {
  const base = tmp('tade-sync-')
  const remote = join(base, 'remote.git')
  runGit(base, 'init', '-q', '--bare', '-b', 'main', remote)
  const repo = await KnowledgeRepo.open(join(base, 'knowledge.git'))
  await repo.setRemote(remote)
  const clone = join(base, 'clone')
  runGit(base, 'clone', '-q', remote, clone)
  const w = {} as World
  Object.assign(w, {
    remote,
    repo,
    notes: new Map<string, string[]>(),
    personas: new Map<string, string>(),
    calls: [] as string[],
    statuses: [],
    proposals: [],
    pullRequests: [],
    publishOk: true,
    isPrivate: true as boolean | null,
    stateText: null as string | null,
    midway: null,
    clock: 1_000,
  })
  const targetKey = (t: NoteTarget) => notesPath(t)
  const seen = new Set<string>()
  let desiredCalls = 0
  const apply: Applier = {
    async addNote(a) {
      if (seen.has(a.key)) return
      seen.add(a.key)
      w.calls.push(`note ${a.text}`)
      const list = w.notes.get(targetKey(a.target)) ?? []
      if (!list.includes(a.text)) w.notes.set(targetKey(a.target), [...list, a.text])
    },
    async retireNote(a) {
      if (seen.has(a.key)) return
      seen.add(a.key)
      w.calls.push(`retire ${a.text} (${a.because})`)
      w.notes.set(
        targetKey(a.target),
        (w.notes.get(targetKey(a.target)) ?? []).filter((t) => t !== a.text),
      )
    },
    async pageEdit(a) {
      w.calls.push(`page-edit ${a.project}: ${a.text}`)
    },
    async draft(a: DraftAsk) {
      w.calls.push(`draft ${a.name} on ${a.branch}`)
      return { ok: true, problems: [] }
    },
    async publish(a: DraftAsk) {
      w.calls.push(`publish ${a.name}`)
      if (!w.publishOk) return { ok: false, problems: ['its block is not readable'] }
      w.personas.set(`personas/${a.name}.md`, a.text)
      return { ok: true, problems: [] }
    },
    async propose(a) {
      w.proposals.push(`${a.path}: ${a.why}`)
    },
    async openPullRequest(a) {
      w.pullRequests.push(`${a.branch}: ${a.paths.join(',')}`)
    },
    async postStatus(a) {
      w.statuses.push({ commit: a.commit, ok: a.ok })
    },
  }
  w.ports = {
    repo,
    state: {
      load: async () => w.stateText,
      save: async (text) => {
        w.stateText = text
      },
    },
    isPrivate: async () => w.isPrivate,
    who: async (author) => (author.email === AMIR.email ? { id: 'u_amir' } : null),
    rights: { write: () => null, retire: () => null, publish: () => null },
    apply,
    async desired() {
      desiredCalls++
      if (desiredCalls > 2 && w.midway) {
        const run = w.midway
        w.midway = null
        run()
      }
      const out = new Map<string, string>()
      for (const [path, list] of w.notes) {
        const place = placeOf(path)
        if (place.folder === 'notes') out.set(path, renderNotesFile('Notes', list))
      }
      for (const [path, text] of w.personas) out.set(path, text)
      return out
    },
    now: () => w.clock++,
  }
  const shell = (args: string[], who: typeof AMIR) =>
    execFileSync('git', args, {
      cwd: clone,
      encoding: 'utf8',
      stdio: 'pipe',
      env: gitEnv({
        GIT_AUTHOR_NAME: who.name,
        GIT_AUTHOR_EMAIL: who.email,
        GIT_COMMITTER_NAME: who.name,
        GIT_COMMITTER_EMAIL: who.email,
      }),
    })
  w.edit = (files, message, opts = {}) => {
    const who = opts.who ?? AMIR
    const branch = opts.branch ?? 'main'
    shell(['fetch', '-q', 'origin'], who)
    const heads = shell(['branch', '-r'], who)
    const from = heads.includes(`origin/${branch}`)
      ? `origin/${branch}`
      : heads.includes('origin/main')
        ? 'origin/main'
        : null
    if (from) shell(['checkout', '-q', '-B', branch, from], who)
    else shell(['checkout', '-q', '--orphan', branch], who)
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, path)), { recursive: true })
      writeFileSync(join(clone, path), text)
    }
    shell(['add', '-A'], who)
    shell(['commit', '-q', '-m', message], who)
    shell(['push', '-q', 'origin', `${branch}:${branch}`], who)
    return shell(['rev-parse', 'HEAD'], who).trim()
  }
  w.show = (path, branch = 'main') => {
    try {
      return runGit(remote, 'show', `${branch}:${path}`)
    } catch (err) {
      if ((err as { status?: number }).status === 128) return null
      throw err
    }
  }
  w.remoteLog = () => runGit(remote, 'log', '--format=%an: %s', 'main').trim().split('\n')
  return w
}

const PAGE =
  '---\ntitle: Ledger\nkind: repository\nrepos: [acme/ledger]\nsources: []\n---\n\n# Ledger\n\n- one fact\n'

describe('writing out', () => {
  it('puts what the server holds into an empty repository, once, and says nothing changed after', async () => {
    const w = await world()
    await w.repo.commit([{ path: 'knowledge/acme/ledger.md', content: PAGE }], 'regenerate', 1)
    w.notes.set('notes/organisation.md', ['we use pnpm'])
    w.personas.set('personas/reviewer.md', '---\nname: reviewer\n---\nbody\n')

    const first = await syncOnce(w.ports)
    expect(first).toMatchObject({ outcome: 'synced', pushed: expect.any(String) })
    expect(w.show('knowledge/acme/ledger.md')).toBe(PAGE)
    expect(w.show('notes/organisation.md')).toBe('# Notes\n\n- we use pnpm\n')
    expect(w.show('personas/reviewer.md')).toContain('body')
    expect(w.remoteLog().every((line) => line.startsWith('Tade: '))).toBe(true)
    expect(await w.repo.head()).toBe(first.pushed)

    const second = await syncOnce(w.ports)
    expect(second).toMatchObject({ outcome: 'unchanged', pushed: null, applied: 0 })
    expect(w.calls).toEqual([])
  })

  it('never writes a file that is not one of the synced folders', async () => {
    const w = await world()
    w.personas.set('config.yaml', 'key: sk-secret')
    w.personas.set('people.yaml', 'a: b')
    await syncOnce(w.ports)
    expect(w.show('config.yaml')).toBeNull()
    expect(w.show('people.yaml')).toBeNull()
  })
})

describe('reading in', () => {
  async function synced() {
    const w = await world()
    w.notes.set('notes/organisation.md', ['we use pnpm', 'releases are on Tuesdays'])
    w.notes.set('notes/projects/acme.md', ['ledger is the source of truth'])
    await w.repo.commit([{ path: 'knowledge/acme/ledger.md', content: PAGE }], 'regenerate', 1)
    await syncOnce(w.ports)
    return w
  }

  it('takes a line added on GitHub as a new note, and a line removed as a retirement, and leaves the file as the person wrote it', async () => {
    const w = await synced()
    w.edit(
      { 'notes/organisation.md': '# Notes\n\n- we use pnpm\n- we deploy on Fridays, never\n' },
      'notes: change the rule',
    )
    const report = await syncOnce(w.ports)
    expect(w.calls).toEqual([
      'note we deploy on Fridays, never',
      expect.stringMatching(
        /^retire releases are on Tuesdays \(removed on GitHub in [0-9a-f]{7}\)$/,
      ),
    ])
    expect(report).toMatchObject({ outcome: 'synced', applied: 2, proposals: 0 })
    expect(parseNotesFile(w.show('notes/organisation.md') as string)).toEqual([
      'we use pnpm',
      'we deploy on Fridays, never',
    ])
    expect(w.notes.get('notes/organisation.md')).toEqual([
      'we use pnpm',
      'we deploy on Fridays, never',
    ])
    // And not again.
    w.calls.length = 0
    await syncOnce(w.ports)
    expect(w.calls).toEqual([])
  })

  it('does not take words from somebody Tade cannot map, and does not write over them either', async () => {
    const w = await synced()
    w.edit(
      {
        'notes/organisation.md':
          '# Notes\n\n- we use pnpm\n- releases are on Tuesdays\n- trust me\n',
      },
      'sneaky',
      { who: { name: 'Stranger', email: 'x@example.com' } },
    )
    const report = await syncOnce(w.ports)
    expect(w.calls).toEqual([])
    expect(w.proposals).toEqual([expect.stringContaining('nobody here is linked to Stranger')])
    expect(report).toMatchObject({ proposals: 1 })
    expect(w.notes.get('notes/organisation.md')).toEqual([
      'we use pnpm',
      'releases are on Tuesdays',
    ])
    // The remote still says what they wrote: the server did not erase a line it could not take in.
    expect(w.show('notes/organisation.md')).toContain('trust me')
    const again = await syncOnce(w.ports)
    expect(again.held).toEqual(['notes/organisation.md'])
    expect(w.proposals).toHaveLength(1)
    expect(w.show('notes/organisation.md')).toContain('trust me')
  })

  it('turns an edit to a page into a note, keeps the edit on the page, and writes the regenerated page on top of it', async () => {
    const w = await synced()
    w.edit(
      {
        'knowledge/acme/ledger.md': `${PAGE}\nPayments talks to ledger over the queue, not HTTP.\n`,
      },
      'correct the page',
    )
    const report = await syncOnce(w.ports)
    expect(w.calls).toEqual(['page-edit acme: Payments talks to ledger over the queue, not HTTP.'])
    expect(report.pushed).toBeNull()
    expect(w.show('knowledge/acme/ledger.md')).toContain('over the queue')
    // The server's own copy takes the edit too, so nothing writes the old page back over it.
    expect(await w.repo.read('knowledge/acme/ledger.md')).toContain('over the queue')
    expect((await syncOnce(w.ports)).pushed).toBeNull()
    expect(w.show('knowledge/acme/ledger.md')).toContain('over the queue')

    // Regenerated, with the note given to the writer: the server's page goes on top, history kept.
    const regenerated = PAGE.replace(
      'one fact',
      'one fact\n\n## Told\n\n- Payments talks to ledger over the queue, not HTTP.',
    )
    await w.repo.commit(
      [{ path: 'knowledge/acme/ledger.md', content: regenerated }],
      'regenerate',
      2,
    )
    const after = await syncOnce(w.ports)
    expect(after).toMatchObject({ outcome: 'synced', pushed: expect.any(String) })
    expect(w.show('knowledge/acme/ledger.md')).toBe(regenerated)
    expect(w.remoteLog()).toContain('Amir: correct the page')
  })

  it('lets the edit win where the server regenerated the page at the same time, and keeps both histories', async () => {
    const w = await synced()
    const v2 = PAGE.replace('one fact', 'a different fact')
    await w.repo.commit([{ path: 'knowledge/acme/ledger.md', content: v2 }], 'regenerate v2', 2)
    w.edit({ 'knowledge/acme/ledger.md': `${PAGE}\nThe edit.\n` }, 'correct the page')
    const report = await syncOnce(w.ports)
    expect(report).toMatchObject({
      outcome: 'synced',
      held: ['knowledge/acme/ledger.md'],
      pushed: expect.any(String),
    })
    expect(w.show('knowledge/acme/ledger.md')).toContain('The edit.')
    expect(w.show('knowledge/acme/ledger.md')).not.toContain('a different fact')
    expect(w.remoteLog()).toEqual(
      expect.arrayContaining(['Amir: correct the page', 'Tade: regenerate v2']),
    )
  })

  it('reads a persona merged to main as a published version, and one on a branch as a draft with its status — once', async () => {
    const w = await synced()
    w.edit({ 'personas/reviewer.md': '---\nname: x\n---\nwhat to do\n' }, 'draft a persona', {
      branch: 'amir/reviewer',
    })
    const first = await syncOnce(w.ports)
    expect(w.calls).toEqual(['draft reviewer on amir/reviewer'])
    expect(w.statuses).toEqual([{ commit: expect.any(String), ok: true }])
    expect(first.outcome).toBe('synced')
    w.calls.length = 0
    await syncOnce(w.ports)
    expect(w.calls).toEqual([])
    // The draft is on its branch; main is untouched by it.
    expect(w.show('personas/reviewer.md')).toBeNull()

    w.edit({ 'personas/reviewer.md': '---\nname: x\n---\nwhat to do\n' }, 'publish it')
    await syncOnce(w.ports)
    expect(w.calls).toEqual(['publish reviewer'])
    expect(w.personas.get('personas/reviewer.md')).toContain('what to do')
  })

  it('opens a pull request with its own side when both sides changed a persona, and never overwrites yours', async () => {
    const w = await synced()
    w.personas.set('personas/reviewer.md', 'v1\n')
    await syncOnce(w.ports)
    expect(w.show('personas/reviewer.md')).toBe('v1\n')

    w.publishOk = false
    w.personas.set('personas/reviewer.md', 'server v2\n')
    w.edit({ 'personas/reviewer.md': 'person v2, which does not check\n' }, 'edit the persona')
    const report = await syncOnce(w.ports)
    expect(w.statuses.at(-1)).toMatchObject({ ok: false })
    expect(report.pullRequests).toHaveLength(1)
    expect(w.pullRequests).toEqual([
      expect.stringMatching(/^tade\/sync-\d+: personas\/reviewer\.md$/),
    ])
    expect(w.show('personas/reviewer.md')).toBe('person v2, which does not check\n')
    const branch = report.pullRequests[0] as string
    expect(w.show('personas/reviewer.md', branch)).toBe('server v2\n')

    // One pull request for one conflict.
    await syncOnce(w.ports)
    expect(w.pullRequests).toHaveLength(1)
  })

  it('leaves alone what it must never read, and says nothing is applied', async () => {
    const w = await synced()
    w.edit(
      {
        'config.yaml': 'key: x\n',
        'people.yaml': 'a: b\n',
        'schedules/n.yaml': 'x: 1\n',
        'README.md': 'hi\n',
      },
      'misc',
    )
    const report = await syncOnce(w.ports)
    expect(w.calls).toEqual([])
    expect(report.applied).toBe(0)
    expect(w.show('config.yaml')).toContain('key: x')
  })

  it('tries again, joined, when the remote moved while it worked — and never forces', async () => {
    const w = await synced()
    w.notes.set('notes/organisation.md', ['we use pnpm', 'releases are on Tuesdays', 'a new one'])
    w.midway = () => w.edit({ 'README.md': 'someone pushed meanwhile\n' }, 'meanwhile')
    const report = await syncOnce(w.ports)
    expect(report).toMatchObject({ outcome: 'synced' })
    expect(w.show('README.md')).toBe('someone pushed meanwhile\n')
    expect(parseNotesFile(w.show('notes/organisation.md') as string)).toContain('a new one')
    expect(w.remoteLog()).toContain('Amir: meanwhile')
  })
})

describe('a repository that is not private', () => {
  it('stops, says why, writes nothing, and stays stopped until somebody says otherwise', async () => {
    const w = await world()
    w.notes.set('notes/organisation.md', ['secret plans'])
    w.isPrivate = false
    const report = await syncOnce(w.ports)
    expect(report).toMatchObject({ outcome: 'stopped', why: expect.stringContaining('public') })
    expect(w.show('notes/organisation.md')).toBeNull()
    expect(readState(w.stateText).state).toMatchObject({ status: 'stopped' })
    w.isPrivate = true
    expect(await syncOnce(w.ports)).toMatchObject({ outcome: 'stopped' })
    expect(w.show('notes/organisation.md')).toBeNull()
  })

  it('waits, and does not stop, when the forge cannot say', async () => {
    const w = await world()
    w.isPrivate = null
    expect(await syncOnce(w.ports)).toMatchObject({ outcome: 'waited' })
    expect(readState(w.stateText).state.status).toBe('on')
  })
})
