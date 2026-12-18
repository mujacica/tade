import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IntakeCandidate, Schedule } from '@tade/core'
import type { ExtensionHost, Finding } from '@tade/extensions-core'
import { inboxFrom, readTaskFile, Workbench } from '@tade/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { heldIntake } from '../src/server-intake.ts'

// What the server's held Tade does when the person at its machine refuses or
// retries a request from outside (`tade server intake refuse|retry`): the
// workbench's own doors, against a real repository and a real journal, with
// the one thing only the held Tade has — a watch to ask the source again —
// standing in for the extension that would.

const watch = (): Schedule => ({
  id: 'intake-linear',
  name: 'intake linear',
  project: 'app',
  said: '',
  when: { every: '5m' },
  does: { kind: 'watch', watch: 'intake.linear', input: {}, found: 'agent', most: 1 },
  missed: 'skip',
  by: 'you',
  created: '2026-10-01T08:00:00.000Z',
})

const candidate = (over: Partial<IntakeCandidate> = {}): IntakeCandidate => ({
  source: 'linear',
  externalId: 'req-1',
  revision: '1',
  url: 'https://example.invalid/req-1',
  requester: { id: 'kim', label: 'Kim', bot: false },
  from: 'app',
  verbatim: 'the export button 500s when the selection is empty',
  material: { ref: 'req-1.0001.json', hash: 'sha256:aaa' },
  attachments: [],
  sourceAt: '2026-10-09T00:00:00.000Z',
  seenAt: '2026-10-09T00:01:00.000Z',
  correlation: 'req-1-1',
  ...over,
})

const finding = (one: IntakeCandidate): Finding => ({
  key: `linear:${one.externalId}:${one.revision}`,
  title: `linear ${one.externalId}`,
  intake: one,
})

const AGENT = { title: 'linear req-1', prompt: 'A request came in from linear (req-1).' }

/** A watch whose every look finds what it is given, and counts what it was asked. */
function sourceOf(found: Finding[]) {
  const asked: { watch: string; since: string | null; turnedOn: string }[] = []
  const host: Pick<ExtensionHost, 'look'> = {
    look: async (id, request) => {
      asked.push({ watch: id, since: request.since, turnedOn: request.turnedOn })
      return { found, since: 'cursor-2', said: null, read: [], agent: async () => AGENT }
    },
  }
  return { host, asked }
}

describe('refusing and retrying a request at the server', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let client: Workbench

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-server-intake-')
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'projects:',
        '  app:',
        `    root: ${repo.root}`,
        'surfaces:',
        '  intake:',
        '    enabled: true',
        '    sources:',
        '      linear:',
        '        accept: true',
        '        projects: [app]',
        '        from: [kim]',
        '',
      ].join('\n'),
    )
    client = await Workbench.open({ home, version: '9.9.9', sessionsRoot: tmp('tade-sessions-') })
    await client.setSchedule(watch(), 'you')
  })

  afterEach(async () => {
    await client?.close().catch(() => {})
  })

  const row = async () => {
    const first = (await inboxFrom({ home, events: await client.log.read({}) }))[0]
    if (!first) throw new Error('nothing in the inbox')
    return first
  }

  const doors = (host: Pick<ExtensionHost, 'look'>) =>
    heldIntake({
      client,
      extensions: host,
      configPath: join(home, 'config.yaml'),
      config: client.config,
    })

  it('reads what the desk draws: the inbox as the CLI folds it, and each grant as the file says it now', async () => {
    await client.watchFound('intake-linear', finding(candidate()), { agent: AGENT })
    const { host, asked } = sourceOf([])
    const held = doors(host)
    const first = await held.read()
    expect(first.rows).toEqual(await inboxFrom({ home, events: await client.log.read({}) }))
    expect(first.rows.map((one) => [one.item, one.state])).toEqual([['linear:req-1', 'proposed']])
    expect(first.grants.linear).toMatchObject({
      path: 'surfaces.intake.sources.linear',
      on: true,
      accept: true,
      projects: ['app'],
      from: ['kim'],
    })
    expect(first.grants.github).toMatchObject({ accept: false, projects: [] })
    // The grant is read when asked, not when the Tade opened: an act is checked against it.
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\nsurfaces:\n  intake:\n    enabled: false\n`,
    )
    expect((await held.read()).grants.linear).toMatchObject({ on: false, accept: false })
    // Reading asks the source nothing.
    expect(asked).toEqual([])
  })

  it('refuses one: parked, held, written down as a person’s, and the reason kept here', async () => {
    await client.watchFound('intake-linear', finding(candidate()), { agent: AGENT })
    const { host, asked } = sourceOf([])
    const answered = await doors(host).refuse({ item: 'linear:req-1', why: 'not this week' })
    expect(String(answered.said)).toContain('req-1 is refused: not this week')
    expect(answered.tasks).toEqual(['app/linear-req-1'])
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(true)
    const one = await row()
    expect(one.state).toBe('refused')
    // A person's refusal, which is the one the outbox answers `declined`.
    expect(one.refusal).toBe('by_hand')
    // Refusing asks the source nothing.
    expect(asked).toEqual([])
    // And once is the answer: a second refusal is refused.
    await expect(doors(host).refuse({ item: 'linear:req-1', why: null })).rejects.toThrow(
      /already refused/,
    )
  })

  it('retries one that gave up: the source is asked once, from the start, and the work comes back', async () => {
    const where = {
      item: 'linear:req-1',
      source: 'linear',
      external_id: 'req-1',
      revision: '1',
      project: 'app',
      requester: 'kim',
      watch: 'intake.linear',
      schedule: 'intake-linear',
    }
    await client.log.append({ type: 'intake_received', detail: where })
    await client.log.append({
      type: 'intake_held',
      detail: { ...where, problem: 'the source would not answer', gave_up: true },
    })
    expect((await row()).state).toBe('failure')

    const other = candidate({ externalId: 'req-2', correlation: 'req-2-1' })
    const { host, asked } = sourceOf([finding(other), finding(candidate())])
    const answered = await doors(host).retry({ item: 'linear:req-1' })
    expect(String(answered.said)).toContain('app/linear-req-1')
    expect(asked).toEqual([
      { watch: 'intake.linear', since: null, turnedOn: '2026-10-01T08:00:00.000Z' },
    ])
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(true)
    expect((await row()).state).toBe('proposed')
    // Only the one asked for was taken in, and the look moved no cursor.
    expect(await readTaskFile(home, 'app/linear-req-2')).toBeNull()
    expect(await client.log.read({ types: ['watch_checked'] })).toHaveLength(0)
  })

  it('says so when the source no longer offers it, and makes nothing', async () => {
    const where = {
      item: 'linear:req-1',
      source: 'linear',
      external_id: 'req-1',
      revision: '1',
      project: 'app',
      requester: 'kim',
      watch: 'intake.linear',
      schedule: 'intake-linear',
    }
    await client.log.append({ type: 'intake_received', detail: where })
    await client.log.append({
      type: 'intake_held',
      detail: { ...where, problem: 'the source would not answer', gave_up: true },
    })
    const { host } = sourceOf([])
    await expect(doors(host).retry({ item: 'linear:req-1' })).rejects.toThrow(
      /linear no longer offers req-1 to intake linear/,
    )
    expect(await readTaskFile(home, 'app/linear-req-1')).toBeNull()
    expect((await row()).state).toBe('failure')
  })

  it('will not retry one that has not failed, and never asks the source', async () => {
    await client.watchFound('intake-linear', finding(candidate()), { agent: AGENT })
    const { host, asked } = sourceOf([finding(candidate())])
    await expect(doors(host).retry({ item: 'linear:req-1' })).rejects.toThrow(
      /nothing about req-1 has failed/,
    )
    expect(asked).toEqual([])
  })
})
