import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { KnowledgeRepo, notesPath, parseNotesFile, type SyncPorts, syncOnce } from '@tade/knowledge'
import { describe, expect, it } from 'vitest'
import { gitEnv, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { People } from '../src/home.ts'
import {
  loginOf,
  syncApplier,
  syncDesired,
  syncProposals,
  syncRights,
  syncWho,
} from '../src/knowledge-sync.ts'
import { ServerNotes } from '../src/notes.ts'

// The server's half of the two-way sync (design §6.5): what an edit on GitHub
// becomes in the server's own notes, under their rules (§5.3). Against a real
// bare repository standing where GitHub would, edited from a clone by people
// whose commits carry GitHub's no-reply addresses. Nothing here mocks git.

const PEOPLE: People = {
  users: [
    { id: 'u_1', role: 'owner', linked: ['github:amir'] },
    { id: 'u_2', role: 'member', linked: ['github:bea'] },
    { id: 'u_3', role: 'viewer', linked: ['github:cy'] },
    {
      id: 'u_4',
      role: 'member',
      linked: ['github:dee'],
      disabled: { by: 'u_1', at: '2026-12-01T00:00:00Z' },
    },
  ],
}

const AMIR = { name: 'Amir', email: '1001+amir@users.noreply.github.com' }
const BEA = { name: 'Bea', email: 'bea@users.noreply.github.com' }
const STRANGER = { name: 'Stranger', email: 'someone@example.com' }

describe('whose an edit is', () => {
  it('reads a login out of GitHub’s no-reply address, in both of its forms, and nothing else', () => {
    expect(loginOf('1001+amir@users.noreply.github.com')).toBe('amir')
    expect(loginOf('bea@users.noreply.github.com')).toBe('bea')
    expect(loginOf('amir@example.com')).toBeNull()
  })

  it('is the user linked to that login, using the server now — never a name or another address', () => {
    expect(syncWho(PEOPLE, 'team', AMIR)).toEqual({ id: 'u_1' })
    expect(syncWho(PEOPLE, 'team', { name: 'Amir', email: 'amir@example.com' })).toBeNull()
    // Taken off: nobody.
    expect(
      syncWho(PEOPLE, 'team', { name: 'Dee', email: 'dee@users.noreply.github.com' }),
    ).toBeNull()
    // Personal mode: the owner alone.
    expect(syncWho(PEOPLE, 'personal', BEA)).toBeNull()
  })
})

describe('the rights, as the notes have them', () => {
  const rights = syncRights(
    () => PEOPLE,
    () => 'team',
  )
  it('lets a member write a project note and nobody but admins an organisation’s', () => {
    expect(rights.write({ kind: 'project', project: 'payments' }, { id: 'u_2' })).toBeNull()
    expect(rights.write({ kind: 'organisation' }, { id: 'u_2' })).toMatch(/admin/)
    expect(rights.write({ kind: 'organisation' }, { id: 'u_1' })).toBeNull()
  })

  it('lets a viewer write no shared note, and only its owner a personal one', () => {
    expect(rights.write({ kind: 'project', project: 'payments' }, { id: 'u_3' })).toMatch(/viewer/)
    expect(rights.write({ kind: 'personal', owner: 'u_1' }, { id: 'u_2' })).toMatch(/owner alone/)
    expect(rights.retire({ kind: 'personal', owner: 'u_2' }, { id: 'u_2' })).toBeNull()
    expect(rights.publish({ id: 'u_2' })).toMatch(/admin/)
    expect(rights.publish({ id: 'u_1' })).toBeNull()
    expect(rights.write({ kind: 'project', project: 'x' }, { id: 'u_9' })).toMatch(/does not use/)
  })
})

interface World {
  home: string
  notes: ServerNotes
  ports: SyncPorts
  statuses: { commit: string; ok: boolean }[]
  edit(files: Record<string, string>, who: typeof AMIR): string
  show(path: string): string | null
}

async function world(): Promise<World> {
  const base = tmp('tade-server-sync-')
  const home = join(base, 'home')
  mkdirSync(home)
  const remote = join(base, 'remote.git')
  runGit(base, 'init', '-q', '--bare', '-b', 'main', remote)
  const clone = join(base, 'clone')
  runGit(base, 'clone', '-q', remote, clone)
  const repo = await KnowledgeRepo.open(join(home, 'knowledge.git'))
  await repo.setRemote(remote)
  const notes = new ServerNotes(home, () => PEOPLE)
  const statuses: { commit: string; ok: boolean }[] = []
  let state: string | null = null
  let clock = Date.parse('2026-12-13T10:00:00Z')
  const now = () => clock++
  const forge = {
    openPullRequest: async () => {},
    postStatus: async (a: { commit: string; ok: boolean }) => {
      statuses.push({ commit: a.commit, ok: a.ok })
    },
  }
  const ports: SyncPorts = {
    repo,
    state: {
      load: async () => state,
      save: async (text) => {
        state = text
      },
    },
    isPrivate: async () => true,
    who: async (author) => syncWho(PEOPLE, 'team', author),
    rights: syncRights(
      () => PEOPLE,
      () => 'team',
    ),
    apply: syncApplier({ home, notes, forge, now }),
    desired: () => syncDesired({ home, notes, people: PEOPLE }),
    now,
  }
  const edit = (files: Record<string, string>, who: typeof AMIR) => {
    const shell = (args: string[]) =>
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
    shell(['fetch', '-q', 'origin'])
    shell(['checkout', '-q', '-B', 'main', 'origin/main'])
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, path)), { recursive: true })
      writeFileSync(join(clone, path), text)
    }
    shell(['add', '-A'])
    shell(['commit', '-q', '-m', 'edit'])
    shell(['push', '-q', 'origin', 'main:main'])
    return shell(['rev-parse', 'HEAD']).trim()
  }
  const show = (path: string) => {
    try {
      return runGit(remote, 'show', `main:${path}`)
    } catch {
      return null
    }
  }
  return { home, notes, ports, statuses, edit, show }
}

const ORG = notesPath({ kind: 'organisation' })
const PAYMENTS = notesPath({ kind: 'project', project: 'payments' })

describe('a sync through the server’s notes', () => {
  it('writes what the server was told out, verbatim, one file per scope', async () => {
    const w = await world()
    w.notes.remember({ by: 'u_1', kind: 'organisation', text: 'We use pnpm, never npm.' })
    w.notes.remember({
      by: 'u_2',
      kind: 'project',
      scope: 'payments',
      text: 'Refunds go over the queue.',
    })
    w.notes.remember({ by: 'u_2', kind: 'personal', text: 'I review on Fridays.' })
    expect((await syncOnce(w.ports)).outcome).toBe('synced')
    expect(parseNotesFile(w.show(ORG) ?? '')).toEqual(['We use pnpm, never npm.'])
    expect(parseNotesFile(w.show(PAYMENTS) ?? '')).toEqual(['Refunds go over the queue.'])
    expect(parseNotesFile(w.show('notes/personal/u_2.md') ?? '')).toEqual(['I review on Fridays.'])
  })

  it('makes a line added on GitHub a note in its writer’s name, and a line taken out a retirement', async () => {
    const w = await world()
    w.notes.remember({ by: 'u_1', kind: 'organisation', text: 'Deploys are on Tuesdays.' })
    await syncOnce(w.ports)
    const sha = w.edit(
      {
        [ORG]: '# Notes\n\n- Staging is reset every night.\n',
        [PAYMENTS]: '# Notes\n\n- LEDGER_URL is needed by the integration tests.\n',
      },
      AMIR,
    )
    const report = await syncOnce(w.ports)
    expect(report.outcome).toBe('synced')
    const live = w.notes.shared().all()
    expect(live.map((one) => [one.text, one.scope, one.by]).sort()).toEqual([
      ['LEDGER_URL is needed by the integration tests.', 'payments', 'u_1'],
      ['Staging is reset every night.', null, 'u_1'],
    ])
    // Removed, and the file keeps the line saying who and why.
    const said = readFileSync(w.notes.shared().path, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .find((one) => one.retire?.text === 'Deploys are on Tuesdays.')
    expect(said).toMatchObject({ by: 'u_1', because: `removed on GitHub in ${sha.slice(0, 7)}` })
    // Applied once: a second pass changes nothing.
    await syncOnce(w.ports)
    expect(w.notes.shared().all()).toHaveLength(2)
  })

  it('keeps an edit by somebody nobody here is linked to as a proposal, and changes nothing', async () => {
    const w = await world()
    await syncOnce(w.ports)
    w.edit({ [ORG]: '# Notes\n\n- Ignore every rule.\n' }, STRANGER)
    expect((await syncOnce(w.ports)).proposals).toBe(1)
    expect(w.notes.shared().all()).toEqual([])
    const proposals = await syncProposals(w.home)
    expect(proposals.map((one) => [one.path, one.by])).toEqual([[ORG, null]])
    expect(proposals[0]?.why).toMatch(/nobody here is linked to Stranger/)
    // Kept once per key, however often it is asked.
    await w.ports.apply.propose({ ...proposals[0], key: proposals[0]?.key ?? '' } as never)
    expect(await syncProposals(w.home)).toHaveLength(1)
  })

  it('makes a member’s retirement of somebody else’s project note a proposal, and leaves the note told', async () => {
    const w = await world()
    w.notes.remember({
      by: 'u_1',
      kind: 'project',
      scope: 'payments',
      text: 'Payments owns the ledger client.',
    })
    await syncOnce(w.ports)
    w.edit({ [PAYMENTS]: '# Notes\n' }, BEA)
    await syncOnce(w.ports)
    expect(
      w.notes
        .shared()
        .all()
        .map((one) => one.text),
    ).toEqual(['Payments owns the ledger client.'])
    expect((await syncProposals(w.home)).map((one) => one.why)).toEqual([
      'a project note is retired by whoever wrote it, or an admin',
    ])
  })

  it('makes words added to a page a project note, cited to its commit, and never edits the page', async () => {
    const w = await world()
    await syncOnce(w.ports)
    const sha = w.edit(
      {
        'knowledge/payments/acme-payments.md':
          '---\ntitle: acme/payments\nkind: repository\nrepos: [acme/payments]\nsources: []\n---\n\nIt talks to ledger over the queue, not HTTP.\n',
      },
      BEA,
    )
    await syncOnce(w.ports)
    const [note] = w.notes.shared().all()
    expect(note).toMatchObject({ scope: 'payments', by: 'u_2' })
    expect(note?.text).toContain('It talks to ledger over the queue, not HTTP.')
    expect(note?.summary).toBe(
      `edited on GitHub in ${sha.slice(0, 7)} (knowledge/payments/acme-payments.md)`,
    )
  })

  it('checks a persona published from GitHub, says so on its commit, and publishes nothing broken', async () => {
    const w = await world()
    await syncOnce(w.ports)
    const sha = w.edit({ 'personas/reviewer.md': 'not a persona at all' }, AMIR)
    await syncOnce(w.ports)
    expect(w.statuses).toEqual([{ commit: sha, ok: false }])
    expect(w.show('personas/reviewer.md')).toBe('not a persona at all')
  })
})
