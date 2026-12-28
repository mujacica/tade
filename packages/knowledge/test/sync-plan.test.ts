import { describe, expect, it } from 'vitest'
import {
  added,
  addedWords,
  decide,
  hashOf,
  type InboundCommit,
  notesPath,
  parseNotesFile,
  placeOf,
  planInbound,
  type Rights,
  readState,
  release,
  renderNotesFile,
  type SyncState,
} from '../src/sync-plan.ts'

const allowed: Rights = { write: () => null, retire: () => null, publish: () => null }
const amir = { id: 'u_amir' }

function commit(files: InboundCommit['files'], branch = 'main'): InboundCommit {
  return {
    sha: '3f2a91c0000000000000000000000000000000aa',
    branch,
    authorEmail: 'a@x.io',
    authorName: 'Amir',
    files,
  }
}

describe('what a path in the repository is', () => {
  it('knows each folder, and keeps keys and personal data out of all of them', () => {
    expect(placeOf('knowledge/acme/ledger.md')).toEqual({ folder: 'knowledge', project: 'acme' })
    expect(placeOf('notes/organisation.md')).toEqual({
      folder: 'notes',
      target: { kind: 'organisation' },
    })
    expect(placeOf('notes/projects/acme.md')).toEqual({
      folder: 'notes',
      target: { kind: 'project', project: 'acme' },
    })
    expect(placeOf('notes/personal/u_amir.md')).toEqual({
      folder: 'notes',
      target: { kind: 'personal', owner: 'u_amir' },
    })
    expect(placeOf('personas/reviewer.md')).toEqual({ folder: 'personas', name: 'reviewer' })
    // Templates went on 28 Dec 2026: a file there is nothing sync knows.
    expect(placeOf('templates/release.yaml')).toEqual({ folder: 'other' })
    for (const path of [
      'config.yaml',
      'people.yaml',
      'knowledge/config.yaml',
      'secrets/a.md',
      '.env.local',
      'deploy.pem',
    ]) {
      expect(placeOf(path)).toMatchObject({ folder: 'never' })
    }
    expect(placeOf('schedules/nightly.yaml')).toMatchObject({ folder: 'later' })
    for (const path of [
      'journal/1.jsonl',
      'tasks/a.yaml',
      'conversations/c.md',
      'transcripts/t.md',
    ]) {
      expect(placeOf(path)).toMatchObject({ folder: 'record' })
    }
    for (const path of [
      'README.md',
      'notes/other/x.md',
      'notes/personal/../x.md',
      'personas/Bad Name.md',
      'knowledge/a.md',
    ]) {
      expect(placeOf(path)).toEqual({ folder: 'other' })
    }
  })

  it('puts a note file at the path its target names', () => {
    for (const path of [
      'notes/organisation.md',
      'notes/projects/acme.md',
      'notes/personal/u_amir.md',
    ]) {
      const place = placeOf(path)
      expect(place.folder === 'notes' && notesPath(place.target)).toBe(path)
    }
  })
})

describe('notes files', () => {
  it('are one note per bullet, a note’s later lines indented, and render back the same', () => {
    const text = renderNotesFile('Acme', ['first', 'second line one\nline two'])
    expect(text).toBe('# Acme\n\n- first\n- second line one\n  line two\n')
    expect(parseNotesFile(text)).toEqual(['first', 'second line one\nline two'])
    expect(parseNotesFile('# only a heading\n\nprose\n')).toEqual([])
    expect(renderNotesFile('Empty', [])).toBe('# Empty\n\n')
  })

  it('keeps words as they were said: case, spaces inside and all', () => {
    expect(parseNotesFile('- Payments talks to LEDGER  over the queue\n')).toEqual([
      'Payments talks to LEDGER  over the queue',
    ])
  })

  it('counts repeats when asking what was added', () => {
    expect(added(['a', 'b'], ['a', 'b', 'b', 'c'])).toEqual(['b', 'c'])
    expect(added(['a'], [])).toEqual([])
  })
})

describe('an edit on GitHub', () => {
  it('turns a new line of a notes file into a note and a deleted one into a retirement', () => {
    const actions = planInbound(
      commit([
        {
          path: 'notes/projects/acme.md',
          status: 'M',
          before: '- keep\n- drop\n',
          after: '- keep\n- new one\n',
        },
      ]),
      amir,
      allowed,
    )
    expect(actions).toEqual([
      expect.objectContaining({
        do: 'note',
        text: 'new one',
        target: { kind: 'project', project: 'acme' },
        by: 'u_amir',
      }),
      expect.objectContaining({
        do: 'retire',
        text: 'drop',
        because: 'removed on GitHub in 3f2a91c',
      }),
    ])
  })

  it('treats a changed line as the old one retired and a new one added, never as a reworded note', () => {
    const actions = planInbound(
      commit([
        {
          path: 'notes/organisation.md',
          status: 'M',
          before: '- We use pnpm\n',
          after: '- We use pnpm 12\n',
        },
      ]),
      amir,
      allowed,
    )
    expect(actions.map((a) => a.do)).toEqual(['note', 'retire'])
  })

  it('turns an edit to a page into a note of the added words, on the project, and not into an edit', () => {
    const before = '---\ntitle: t\n---\n\n# T\n\n- route /a\n'
    const after =
      '---\ntitle: t\n---\n\n# T\n\n- route /a\n\nPayments uses the queue, not HTTP.\nSee the ADR.\n'
    const [action, ...rest] = planInbound(
      commit([{ path: 'knowledge/acme/ledger.md', status: 'M', before, after }]),
      amir,
      allowed,
    )
    expect(rest).toEqual([])
    expect(action).toMatchObject({
      do: 'page-edit',
      project: 'acme',
      path: 'knowledge/acme/ledger.md',
      text: 'Payments uses the queue, not HTTP.\nSee the ADR.',
    })
    expect(addedWords(before, after)).toBe('Payments uses the queue, not HTTP.\nSee the ADR.')
    expect(addedWords(null, '---\na: b\n---\none\n\ntwo\n')).toBe('one\n\ntwo')
  })

  it('does not pretend a deleted line of a page is something a person said', () => {
    const [action] = planInbound(
      commit([{ path: 'knowledge/acme/l.md', status: 'M', before: '- a\n- b\n', after: '- a\n' }]),
      amir,
      allowed,
    )
    expect(action).toMatchObject({ do: 'propose', why: expect.stringMatching(/as a note/) })
  })

  it('is a proposal, never a change, when the author is nobody Tade knows or may not do it', () => {
    const file = {
      path: 'notes/organisation.md',
      status: 'M' as const,
      before: '',
      after: '- hello\n',
    }
    expect(planInbound(commit([file]), null, allowed)).toEqual([
      expect.objectContaining({
        do: 'propose',
        by: null,
        why: expect.stringContaining('nobody here is linked to Amir'),
      }),
    ])
    const cannot: Rights = {
      ...allowed,
      write: () => 'an organisation note is written by an admin',
    }
    expect(planInbound(commit([file]), amir, cannot)).toEqual([
      expect.objectContaining({
        do: 'propose',
        by: 'u_amir',
        why: 'an organisation note is written by an admin',
      }),
    ])
    const noRetire: Rights = { ...allowed, retire: () => 'only the owner can retire it' }
    expect(
      planInbound(
        commit([{ path: 'notes/personal/u_bob.md', status: 'M', before: '- x\n', after: '' }]),
        amir,
        noRetire,
      ),
    ).toEqual([expect.objectContaining({ do: 'propose', why: 'only the owner can retire it' })])
  })

  it('makes a draft of a persona on a branch and a published version of it on main — and only for somebody who may publish', () => {
    const file = {
      path: 'personas/reviewer.md',
      status: 'M' as const,
      before: 'old',
      after: '---\nname: x\n---\nbody',
    }
    expect(planInbound(commit([file], 'amir/edit'), amir, allowed)).toEqual([
      expect.objectContaining({
        do: 'draft',
        kind: 'persona',
        name: 'reviewer',
        branch: 'amir/edit',
      }),
    ])
    expect(planInbound(commit([file]), amir, allowed)).toEqual([
      expect.objectContaining({ do: 'publish', branch: 'main' }),
    ])
    const cannot: Rights = { ...allowed, publish: () => 'merging is for admins' }
    expect(planInbound(commit([file]), amir, cannot)).toEqual([
      expect.objectContaining({ do: 'propose' }),
    ])
    // A draft on a branch needs no right to publish.
    expect(planInbound(commit([file], 'b'), amir, cannot)).toEqual([
      expect.objectContaining({ do: 'draft' }),
    ])
    expect(planInbound(commit([{ ...file, status: 'D', after: null }]), amir, allowed)).toEqual([
      expect.objectContaining({ do: 'ignore' }),
    ])
  })

  it('reads notes and pages only from main, and says why it leaves what it leaves', () => {
    expect(
      planInbound(
        commit(
          [{ path: 'notes/organisation.md', status: 'A', before: null, after: '- x\n' }],
          'feature',
        ),
        amir,
        allowed,
      ),
    ).toEqual([])
    const left = planInbound(
      commit([
        { path: 'config.yaml', status: 'M', before: 'a', after: 'b' },
        { path: 'schedules/n.yaml', status: 'A', before: null, after: 'x' },
        { path: 'journal/1.jsonl', status: 'A', before: null, after: 'x' },
        { path: 'README.md', status: 'M', before: 'a', after: 'b' },
        { path: 'knowledge/acme/gone.md', status: 'D', before: 'x', after: null },
      ]),
      amir,
      allowed,
    )
    expect(left.map((a) => a.do)).toEqual(['ignore', 'ignore', 'ignore', 'ignore'])
    expect(left.map((a) => (a.do === 'ignore' ? a.why : '')).join(' ')).toMatch(
      /never put in git.*grant.*record.*regenerated/,
    )
  })
})

describe('when both sides changed a file', () => {
  const notes = placeOf('notes/organisation.md')
  const page = placeOf('knowledge/acme/a.md')
  const persona = placeOf('personas/p.md')

  it('writes a notes file over the remote’s, because both sides are already a union', () => {
    expect(decide(notes, { base: 'a', ours: 'a b', theirs: 'a c', held: false })).toBe('write')
    expect(decide(notes, { base: 'a', ours: 'a b', theirs: 'a c', held: true })).toBe('leave')
  })

  it('lets the edit of a page win over the generated one', () => {
    expect(decide(page, { base: 'v1', ours: 'v2', theirs: 'v1', held: false })).toBe('write')
    expect(decide(page, { base: 'v1', ours: 'v2', theirs: 'edited', held: false })).toBe('leave')
    expect(decide(page, { base: 'v1', ours: 'v1', theirs: 'edited', held: false })).toBe('leave')
    expect(decide(page, { base: 'v1', ours: 'v2', theirs: 'v1', held: true })).toBe('leave')
  })

  it('opens a pull request for a persona and never overwrites', () => {
    expect(decide(persona, { base: 'v1', ours: 'mine', theirs: 'yours', held: false })).toBe(
      'pull-request',
    )
    expect(decide(persona, { base: 'v1', ours: 'mine', theirs: 'v1', held: false })).toBe('write')
    expect(decide(persona, { base: 'v1', ours: 'v1', theirs: 'yours', held: false })).toBe('leave')
    expect(decide(persona, { base: null, ours: 'same', theirs: 'same', held: false })).toBe('same')
    expect(decide(persona, { base: null, ours: null, theirs: 'x', held: false })).toBe('same')
  })
})

describe('what sync remembers', () => {
  it('reads what it wrote, and says so when it cannot', () => {
    const state: SyncState = {
      base: 'abc',
      held: { 'notes/organisation.md': { why: 'x', oursHash: hashOf('y') } },
      proposed: { 'personas/p.md': hashOf('z') },
      seen: { feature: 'def' },
      status: 'stopped',
      why: 'public',
    }
    expect(readState(JSON.stringify(state))).toEqual({ state })
    expect(readState(null).state).toMatchObject({ base: null, status: 'on', held: {} })
    expect(readState('{ not json')).toMatchObject({
      problem: expect.stringMatching(/not readable/),
    })
    expect(readState('[1,2]').state.status).toBe('on')
    expect(readState('{"held":{"a":{"why":1}},"base":3}').state).toMatchObject({
      base: null,
      held: {},
    })
    expect(release(state, 'notes/organisation.md').held).toEqual({})
    expect(hashOf(null)).not.toBe(hashOf(''))
  })
})
