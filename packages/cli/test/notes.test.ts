import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Memory } from '@tade/workbench/memory'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// The CLI is spawned for real: each invocation opens the workbench, does its
// work and closes it. Nothing else may hold the home while it runs.

describe('tade remember and notes', () => {
  let home: string
  let env: Record<string, string>

  interface Result {
    code: number | null
    stdout: string
    stderr: string
  }

  const tade = (...args: string[]): Promise<Result> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, ...args], {
        env: { ...process.env, ...env },
      })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (d: string) => {
        stdout += d
      })
      child.stderr.on('data', (d: string) => {
        stderr += d
      })
      child.on('exit', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
    })

  beforeEach(async () => {
    home = tmp('tade-cli-notes-')
    env = { TADE_HOME: home, TADE_NO_GH: '1', HOME: home }
  })

  it('has nothing to say before it is told anything', async () => {
    const result = await tade('notes')
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('nothing yet')
  })

  it('writes something down and reads it back', async () => {
    const saved = await tade('remember', 'the', 'webhook', 'retries', 'twice')
    expect(saved.code).toBe(0)
    expect(saved.stdout).toBe('noted')

    const notes = await tade('notes')
    expect(notes.stdout).toContain('the webhook retries twice')
  })

  it('keeps the wording exactly, capitals and all', async () => {
    // The whole point of a note is that nothing else can reconstruct it.
    await tade('remember', 'I', 'work', 'from', 'home', 'on', 'Fridays')
    expect((await tade('notes')).stdout).toContain('I work from home on Fridays')
  })

  it('scopes a note, and keeps it out of somewhere else', async () => {
    await tade('remember', '--about', 'checkout/refunds', 'the', 'webhook', 'retries', 'twice')
    await tade('remember', '--about', 'checkout', 'the', 'staging', 'key', 'rotates')
    await tade('remember', 'I', 'work', 'from', 'home')

    const refunds = await tade('notes', 'checkout/refunds')
    expect(refunds.stdout).toContain('the webhook retries twice')
    // What is true of the project is true of its tasks, and general notes always apply.
    expect(refunds.stdout).toContain('the staging key rotates')
    expect(refunds.stdout).toContain('I work from home')

    const elsewhere = await tade('notes', 'search/pagination')
    expect(elsewhere.stdout).not.toContain('the webhook retries twice')
    expect(elsewhere.stdout).toContain('I work from home')
  })

  it('says so when it knows nothing about something', async () => {
    await tade('remember', '--about', 'checkout/refunds', 'something')
    expect((await tade('notes', 'search/pagination')).stdout).toBe(
      'nothing about search/pagination',
    )
  })

  it('reports where each note was filed', async () => {
    await tade('remember', '--about', 'checkout/refunds', 'scoped')
    const saved = await tade('remember', '--about', 'checkout/refunds', 'again')
    expect(saved.stdout).toBe('noted, about checkout/refunds')
  })

  it('keeps a headline beside the words, and says the words first', async () => {
    await tade(
      'remember',
      '--about',
      'checkout',
      '--headline',
      'Staging key rotates monthly',
      'the',
      'staging',
      'key',
      'rotates',
      'on',
      'the',
      '1st',
    )
    const listed = await tade('notes')
    expect(listed.stdout).toContain('the staging key rotates on the 1st')
    expect(listed.stdout).toContain('(Staging key rotates monthly)')
    const json = JSON.parse((await tade('notes', '--json')).stdout)
    expect(json[0]).toMatchObject({
      text: 'the staging key rotates on the 1st',
      summary: 'Staging key rotates monthly',
    })
  })

  it('has a machine-readable form', async () => {
    await tade('remember', '--about', 'checkout', 'the', 'staging', 'key', 'rotates')
    const json = JSON.parse((await tade('notes', '--json')).stdout)
    expect(json).toHaveLength(1)
    expect(json[0]).toMatchObject({ text: 'the staging key rotates', scope: 'checkout' })
    expect(typeof json[0].at).toBe('string')
  })

  it('writes the same words once, and says so the second time', async () => {
    await tade('remember', '--about', 'checkout', 'freeze', 'on', 'Fridays')
    const again = await tade('remember', '--about', 'checkout', 'freeze', 'on', 'Fridays')
    expect(again.stdout).toMatch(/^already noted, on \d{4}-\d{2}-\d{2}, about checkout$/)
    expect(JSON.parse((await tade('notes', '--json')).stdout)).toHaveLength(1)
  })

  it('reads a retired note only when asked for all of them, with who retired it and why', async () => {
    await tade('remember', '--about', 'checkout', 'pause', 'the', 'queue')
    const [taken] = JSON.parse((await tade('notes', '--json')).stdout)
    Memory.open(home).retire({ at: taken.at }, 'they let the queue run', 'you')

    expect((await tade('notes')).stdout).toBe('nothing yet')
    const all = await tade('notes', '--all', 'checkout/refunds')
    expect(all.stdout).toContain('pause the queue')
    expect(all.stdout).toContain('by you: they let the queue run]')
    const json = JSON.parse((await tade('notes', '--json', '--all')).stdout)
    expect(json[0].retired).toMatchObject({ by: 'you', because: 'they let the queue run' })
  })

  it('says which machine a note was taken on, in a file from when notes were shared', async () => {
    await tade('remember', 'taken', 'here')
    const far = { text: 'taken on the box', scope: null, by: 'voice', at: new Date().toISOString() }
    // As a share wrote it: the note, and beside it where it was taken.
    const came = { came: { at: far.at, text: far.text }, from: 'vps', at: far.at }
    appendFileSync(join(home, 'memory.jsonl'), `${JSON.stringify(far)}\n${JSON.stringify(came)}\n`)
    const lines = (await tade('notes')).stdout.split('\n')
    expect(lines.find((line) => line.includes('taken on the box'))).toMatch(/\[taken on vps\]$/)
    expect(lines.find((line) => line.includes('taken here'))).not.toContain('[taken on')
    const json = JSON.parse((await tade('notes', '--json')).stdout)
    expect(json.find((one: { text: string }) => one.text === 'taken on the box').from).toBe('vps')
  })
})
