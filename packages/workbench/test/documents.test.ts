import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  approvedFrom,
  documentsIn,
  type EventInput,
  producesPath,
  type TadeEvent,
  taskDir,
  taskDocumentsDir,
} from '@tade/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  cleanupDocuments,
  type DocumentHome,
  deleteDocument,
  documentOf,
  documentsFolder,
  followsProblem,
  lookForGoneDocuments,
  settleDocuments,
  theirLine,
  triageDocument,
} from '../src/documents.ts'

// Letting a document go, and putting the documents folder in order.
//
// A document outlives its task, so what deletes one is a person asking or the
// cleanup — and the cleanup may only take one somebody decided about. These
// are the file halves of that, against a real home on disk and a journal held
// in memory, because the rule itself is core's (`documentsToCompact`) and is
// tested there.

const DAY = 86_400_000

describe('the documents folder', () => {
  let home: string
  let lines: TadeEvent[]
  let now: number
  let deps: DocumentHome

  const append = async (input: EventInput): Promise<TadeEvent> => {
    const line: TadeEvent = {
      seq: lines.length + 1,
      ts: new Date(now).toISOString(),
      type: input.type,
      urgency: 'notable',
      task: input.task ?? null,
      lane: null,
      run: null,
      detail: input.detail ?? {},
    }
    lines.push(line)
    return line
  }

  /** A task that produced `name`, written at `path`, finished now. */
  const produced = async (task: string, path: string): Promise<void> => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '# what I found\n')
    await append({ type: 'task_done', task, detail: { by: 'agent', produces: path, bytes: 15 } })
  }

  beforeEach(() => {
    home = tmp('tade-documents-')
    lines = []
    now = Date.UTC(2026, 8, 1, 9)
    deps = {
      home,
      log: { read: async () => [...lines], append },
      now: () => new Date(now),
    }
  })

  it('refuses a second decision that arrives while the first is being written down', async () => {
    const path = producesPath(home, 'app/audit', 'notes/AUDIT.md')
    await produced('app/audit', path)
    const about = { task: 'app/audit', path, by: 'orchestrator' as const }
    const came = await Promise.allSettled([
      triageDocument(deps, { ...about, decided: 'nothing follows' }),
      triageDocument(deps, { ...about, decided: 'queue the fix' }),
    ])
    expect(came.map((one) => one.status)).toEqual(['fulfilled', 'rejected'])
    expect(String((came[1] as PromiseRejectedResult).reason)).toContain(
      'already decided about by orchestrator: nothing follows',
    )
    expect(lines.filter((line) => line.type === 'document_triaged')).toHaveLength(1)
  })

  it('deletes one somebody asked for, undecided or not, and writes down who and why', async () => {
    const path = producesPath(home, 'app/audit', 'notes/AUDIT.md')
    await produced('app/audit', path)
    const gone = await deleteDocument(deps, {
      task: 'app/audit',
      path,
      why: 'superseded by the second audit',
      by: 'you',
    })
    expect(gone).toMatchObject({ state: 'deleted', deleted: { by: 'you' } })
    expect(existsSync(path)).toBe(false)
    // The folders it left empty go with it: nothing of the task is left behind.
    expect(existsSync(taskDocumentsDir(home, 'app/audit'))).toBe(false)
    expect(lines.at(-1)).toMatchObject({
      type: 'document_deleted',
      task: 'app/audit',
      detail: { path, by: 'you', explained: 'superseded by the second audit' },
    })
    expect(documentsIn(lines)[0]?.state).toBe('deleted')
  })

  it('refuses with no reason, a path the journal never had, and one already gone', async () => {
    const path = producesPath(home, 'app/audit', 'AUDIT.md')
    await produced('app/audit', path)
    await expect(deleteDocument(deps, { task: 'app/audit', path, why: ' ' })).rejects.toThrow(
      'say why',
    )
    await expect(
      deleteDocument(deps, { task: 'app/audit', path: '/etc/hosts', why: 'x' }),
    ).rejects.toThrow('is not a document')
    await deleteDocument(deps, { task: 'app/audit', path, why: 'done with it' })
    await expect(deleteDocument(deps, { task: 'app/audit', path, why: 'again' })).rejects.toThrow(
      'already gone',
    )
  })

  it('never deletes a file outside that task’s folders, whatever the journal says', async () => {
    // The path comes out of the journal, and a line there is never permission
    // to delete anything else on the disk.
    const elsewhere = join(home, 'config.yaml')
    writeFileSync(elsewhere, 'keep me\n')
    await append({ type: 'task_done', task: 'app/audit', detail: { produces: elsewhere } })
    await expect(
      deleteDocument(deps, { task: 'app/audit', path: elsewhere, why: 'tidy' }),
    ).rejects.toThrow('will not delete it')
    expect(existsSync(elsewhere)).toBe(true)
    expect(lines.some((line) => line.type === 'document_deleted')).toBe(false)
  })

  it('cleans up only what was decided about long enough ago, and says first', async () => {
    const decided = producesPath(home, 'app/decided', 'A.md')
    const undecided = producesPath(home, 'app/undecided', 'B.md')
    await produced('app/decided', decided)
    await produced('app/undecided', undecided)
    await append({
      type: 'document_triaged',
      task: 'app/decided',
      detail: { path: decided, by: 'person', decided: 'nothing follows' },
    })
    now += 40 * DAY

    const would = await cleanupDocuments(deps, { keepDays: 30, apply: false })
    expect(would.map((one) => one.document.task)).toEqual(['app/decided'])
    // Saying is not doing.
    expect(existsSync(decided)).toBe(true)

    const took = await cleanupDocuments(deps, { keepDays: 30, apply: true })
    expect(took).toHaveLength(1)
    expect(existsSync(decided)).toBe(false)
    expect(existsSync(undecided)).toBe(true)
    expect(lines.at(-1)?.detail).toMatchObject({ by: 'cleanup', path: decided })
    expect(String(lines.at(-1)?.detail.explained)).toContain(
      'cleaned up: person decided about it 40 days',
    )
  })

  it('moves what an older agent left in its task’s folder on open, then cleans up', async () => {
    const before = join(taskDir(home, 'app/old'), 'notes', 'R.md')
    await produced('app/old', before)
    const done = await settleDocuments(deps, 30)
    expect(done).toEqual({ moved: 1, deleted: [] })
    const where = producesPath(home, 'app/old', 'notes/R.md')
    expect(existsSync(where)).toBe(true)
    expect(existsSync(before)).toBe(false)
    expect(lines.at(-1)).toMatchObject({
      type: 'document_moved',
      detail: { from: before, into: where },
    })
    expect(documentsIn(lines)[0]).toMatchObject({ path: where, state: 'written' })
    // And a second open has nothing to do.
    expect(await settleDocuments(deps, 30)).toEqual({ moved: 0, deleted: [] })
  })

  it('says what went wrong rather than throwing on the way open', async () => {
    deps = { ...deps, log: { read: async () => Promise.reject(new Error('disk')), append } }
    expect(await settleDocuments(deps, 30)).toEqual({ moved: 0, deleted: [] })
    expect(lines.at(-1)).toMatchObject({ type: 'warning' })
    expect(String(lines.at(-1)?.detail.message)).toContain('disk')
  })

  it('writes down a document whose file went behind Tade’s back, once, and closes it with one decision', async () => {
    const kept = producesPath(home, 'app/kept', 'K.md')
    const deleted = producesPath(home, 'app/deleted', 'D.md')
    const removed = producesPath(home, 'web/plan', 'P.md')
    for (const [task, path] of [
      ['app/kept', kept],
      ['app/deleted', deleted],
      ['web/plan', removed],
    ] as const)
      await produced(task, path)
    // Deleted outside Tade, and a whole project's folder in Tade's home removed.
    rmSync(deleted)
    rmSync(join(home, 'projects', 'web'), { recursive: true })
    const gone = await lookForGoneDocuments(deps)
    expect(gone.map((one) => [one.task, one.lost])).toEqual([
      ['app/deleted', 'file'],
      ['web/plan', 'project'],
    ])
    expect(lines.filter((one) => one.type === 'document_gone').map((one) => one.detail)).toEqual([
      { path: deleted, what: 'file' },
      { path: removed, what: 'project' },
    ])
    // Looked again, nothing new is written: the fold says they are gone already.
    expect(await lookForGoneDocuments(deps)).toEqual([])
    const after = documentsIn(lines)
    expect(after.find((one) => one.task === 'app/kept')?.state).toBe('written')
    expect(after.find((one) => one.task === 'web/plan')?.state).toBe('gone')
    // One act closes it: a decision, which is all there is to say of a gone file.
    await triageDocument(deps, {
      task: 'web/plan',
      path: removed,
      decided: 'its project was removed; nothing follows',
      by: 'orchestrator',
    })
    expect(documentsIn(lines).find((one) => one.task === 'web/plan')?.triaged).not.toBe(null)
    await expect(
      deleteDocument(deps, { task: 'app/deleted', path: deleted, why: 'tidy' }),
    ).rejects.toThrow('close it with a decision instead')
  })

  it('never says a line from another machine is gone for not being on this disk', async () => {
    lines.push({
      seq: 1,
      ts: new Date(now).toISOString(),
      type: 'task_done',
      urgency: 'notable',
      task: 'app/there',
      lane: null,
      run: null,
      detail: { produces: producesPath(home, 'app/there', 'T.md') },
      machine: 'ipax',
    } as TadeEvent)
    expect(await lookForGoneDocuments(deps)).toEqual([])
  })

  it('lets work say it follows a document, and never the document’s own agent', async () => {
    await produced('app/audit', producesPath(home, 'app/audit', 'A.md'))
    const documents = documentsIn(lines)
    expect(followsProblem(documents, ['app/audit'], 'orchestrator')).toBe(null)
    expect(followsProblem(documents, ['app/audit'], 'agent:app/fix')).toBe(null)
    expect(followsProblem(documents, ['app/audit'], 'agent:app/audit')).toContain(
      'cannot say work follows its own document',
    )
    expect(followsProblem(documents, ['app/none'], 'orchestrator')).toContain(
      'produced no document',
    )
  })

  it('names the folder for an agent only once there is something in it', () => {
    expect(documentsFolder(home, 'app')).toBe(null)
    mkdirSync(taskDocumentsDir(home, 'app/audit'), { recursive: true })
    expect(documentsFolder(home, 'app')).toBe(join(home, 'projects', 'app', 'documents'))
  })

  it('finds a document still being written, wherever its agent was told to put it', async () => {
    const dir = taskDir(home, 'app/live')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'task.yaml'),
      [
        'id: app/live',
        'project: app',
        'intent_spoken: write it up',
        'created: 2026-09-01T09:00:00Z',
        'produces: R.md',
      ].join('\n'),
    )
    expect(await documentOf(home, 'app/live')).toBe(producesPath(home, 'app/live', 'R.md'))
    writeFileSync(join(dir, 'R.md'), 'half\n')
    expect(await documentOf(home, 'app/live')).toBe(join(dir, 'R.md'))
    expect(await documentOf(home, 'app/nothing')).toBe(null)
  })
})

describe('a line of the person’s, wherever they put it into words', () => {
  // "If I approve a thing in inbox you are to accept it" (2026-12-25): an
  // Inbox answer of theirs was refused as `said`, and they had to type it again.
  let lines: TadeEvent[]
  const log = {
    read: async () => [...lines],
    append: async (input: EventInput) => {
      const line: TadeEvent = {
        seq: lines.length + 1,
        ts: new Date(Date.UTC(2026, 11, 25, 9) + lines.length * 1000).toISOString(),
        type: input.type,
        urgency: 'notable',
        task: input.task ?? null,
        lane: null,
        run: null,
        detail: input.detail ?? {},
      }
      lines.push(line)
      return line
    },
  }
  const answered = (detail: Record<string, unknown>) =>
    log.append({ type: 'question_answered', task: 'bloode/engine-design', detail })
  beforeEach(() => {
    lines = []
  })

  it('takes their Inbox answer, pressed or typed, here or on their phone, as theirs', async () => {
    await answered({ id: 'q1', answer: 'Approve and start E1', picked: 0, by: 'you' })
    await answered({ id: 'q2', answer: 'go with the smaller one', picked: null, by: 'device d1' })
    expect(await theirLine({ log }, 'approve and start E1', 'start')).toBe('Approve and start E1')
    expect(await theirLine({ log }, 'Go with the smaller one', 'decision')).toBe(
      'go with the smaller one',
    )
  })

  it('takes what their agent’s harness heard them type in its lane, and not what an agent says they said', async () => {
    await log.append({
      type: 'person_answered',
      task: 'app/plan',
      detail: { words: 'ship the plan as it is', how: 'lane' },
    })
    await log.append({
      type: 'person_answered',
      task: 'app/other',
      detail: { words: 'approve everything', how: 'agent' },
    })
    expect(await theirLine({ log }, 'ship the plan')).toBe('ship the plan as it is')
    await expect(theirLine({ log }, 'approve everything')).rejects.toThrow(
      'nothing the person has said lately',
    )
  })

  it('never takes an answer the orchestrator recorded itself, or an agent’s', async () => {
    await answered({ id: 'q1', answer: 'Approve it', picked: 0, by: 'orchestrator' })
    await answered({ id: 'q2', answer: 'Start it now', by: 'agent' })
    await expect(theirLine({ log }, 'approve it')).rejects.toThrow(
      'nothing the person has said lately',
    )
    await expect(theirLine({ log }, 'start it now', 'start')).rejects.toThrow('is not their start')
  })

  it('lets the orchestrator approve a document on their Inbox answer', async () => {
    const path = '/nowhere/projects/bloode/documents/engine-design/engine-design.md'
    await log.append({
      type: 'task_done',
      task: 'bloode/engine-design',
      detail: { by: 'agent', produces: path, bytes: 15 },
    })
    await answered({ id: 'q1', answer: 'Approve and start E1', picked: 0, by: 'you' })
    await triageDocument(
      { log },
      {
        task: 'bloode/engine-design',
        path,
        decided: 'approved: start E1',
        by: 'orchestrator',
        approved: true,
        said: 'Approve and start E1',
      },
    )
    expect(approvedFrom(lines).get('bloode/engine-design')?.approved).toBe(true)
  })
})
