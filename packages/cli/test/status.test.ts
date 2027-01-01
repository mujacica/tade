import { spawnSync } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureServerFile } from '@tade/server/home'
import { describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

function tade(args: string[], env: Record<string, string>) {
  const r = spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env: { ...process.env, TADE_NO_GH: '1', ...env },
  })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr }
}

function setup() {
  const r = mkrepo()
  r.addTask('fresh', { project: 'app', intent: 'add a --json flag to tade lanes' })
  const done = r.addTask('done', { project: 'app' })
  r.commit('feat', undefined, done)
  const tadeHome = r.home
  writeFileSync(join(tadeHome, 'config.yaml'), `projects:\n  app:\n    root: ${r.root}\n`)
  return { TADE_HOME: tadeHome, HOME: tmp('tade-userhome-') }
}

describe('tade status', () => {
  it('--json reports tasks with derived states and verbatim intent', () => {
    const r = tade(['status', '--json'], setup())
    expect(r.code).toBe(0)
    const ws = JSON.parse(r.stdout)
    const tasks = ws.projects[0].tasks
    expect(tasks.map((t: { id: string; state: string }) => [t.id, t.state])).toEqual([
      ['app/done', 'review'],
      ['app/fresh', 'queued'],
    ])
    expect(tasks[1].intent_spoken).toBe('add a --json flag to tade lanes')
  })

  it('human output is terse', () => {
    const r = tade(['status'], setup())
    expect(r.code).toBe(0)
    const lines = r.stdout.trim().split('\n')
    expect(lines[0]).toBe('app')
    expect(lines[1]).toMatch(/^ {2}done\s+review\s+1 commit ahead/)
    expect(lines.length).toBeLessThan(10)
  })

  it('calls an agent that said it is done and sat idle finished, as the window draws it', () => {
    // A live agent lane and a journal: `tade status` from another terminal or
    // over ssh read every live agent as `working, agent running`, a finished
    // one included, because a lane alone cannot say whether a turn ended.
    const env = setup()
    const run = 'app/fresh/agent'
    writeFileSync(
      join(env.TADE_HOME, 'lanes.json'),
      JSON.stringify({
        lanes: [
          {
            id: run,
            task: 'app/fresh',
            kind: 'agent',
            spec: { id: run, cwd: '/tmp', command: '/usr/bin/pi', args: [] },
            // This process: running, so the lane is alive.
            pid: process.pid,
            startedAt: Date.now(),
            title: 'an agent',
            alive: true,
            exitCode: null,
            lastOutputAt: Date.now(),
          },
        ],
      }),
    )
    let seq = 0
    const line = (type: string, detail: Record<string, unknown> = {}) =>
      JSON.stringify({
        seq: ++seq,
        ts: new Date(Date.now() - 60_000 + seq * 1_000).toISOString(),
        type,
        urgency: 'notable',
        task: 'app/fresh',
        lane: null,
        run,
        detail,
      })
    const journal = [
      line('run_started'),
      line('turn_started'),
      line('task_done', { by: 'agent', summary: 'the flag is in' }),
      line('turn_done', { status: 'ok' }),
    ]
    writeFileSync(join(env.TADE_HOME, 'events.jsonl'), `${journal.join('\n')}\n`)

    const said = tade(['status'], env).stdout.split('\n')
    expect(said.find((l) => l.includes('fresh'))).toMatch(
      /^ {2}fresh\s+done\s+finished · the flag is in$/,
    )
    const fresh = JSON.parse(tade(['status', '--json'], env).stdout).projects[0].tasks.find(
      (t: { id: string }) => t.id === 'app/fresh',
    )
    expect(fresh.finished).toMatchObject({ by: 'agent', summary: 'the flag is in' })
    expect(fresh).toMatchObject({ state: 'finished', reason: 'finished' })

    // Answered afterwards, its agent takes one turn and is idle again: still finished.
    journal.push(line('gate_judged', { gate: 'done-gate', run: 'r1', state: 'skipped' }))
    journal.push(line('turn_started'), line('turn_done', { status: 'ok' }))
    writeFileSync(join(env.TADE_HOME, 'events.jsonl'), `${journal.join('\n')}\n`)
    const told = JSON.parse(tade(['status', '--json'], env).stdout).projects[0].tasks.find(
      (t: { id: string }) => t.id === 'app/fresh',
    )
    expect(told).toMatchObject({ state: 'finished', reason: 'finished' })

    // Put back to work after saying so, it is working, as the window says.
    journal.push(line('turn_started'))
    writeFileSync(join(env.TADE_HOME, 'events.jsonl'), `${journal.join('\n')}\n`)
    const again = tade(['status'], env).stdout.split('\n')
    expect(again.find((l) => l.includes('fresh'))).toMatch(/^ {2}fresh\s+working\s+agent running$/)
  })

  it('calls an idle agent with a command it left running working, as the window draws it', () => {
    // The window hears what an agent left running from the run itself; from
    // another terminal only the journal can say, and without it an agent
    // waiting on its own tests read waiting on you here.
    const env = setup()
    const run = 'app/fresh/agent'
    const now = Date.now()
    writeFileSync(
      join(env.TADE_HOME, 'lanes.json'),
      JSON.stringify({
        lanes: [
          {
            id: run,
            task: 'app/fresh',
            kind: 'agent',
            spec: { id: run, cwd: '/tmp', command: '/usr/bin/claude', args: [] },
            pid: process.pid,
            startedAt: now,
            title: 'an agent',
            alive: true,
            exitCode: null,
            lastOutputAt: now,
          },
        ],
      }),
    )
    let seq = 0
    const line = (type: string, detail: Record<string, unknown> = {}) =>
      JSON.stringify({
        seq: ++seq,
        ts: new Date(now - 60_000 + seq * 1_000).toISOString(),
        type,
        urgency: 'routine',
        task: 'app/fresh',
        lane: null,
        run,
        detail,
      })
    const left = [{ kind: 'command', id: 'bmpdy2jeu', until: null }]
    const journal = [
      line('run_started'),
      line('turn_started'),
      line('background_work', { work: left }),
      line('turn_done', { status: 'ok' }),
    ]
    const fresh = () => {
      writeFileSync(join(env.TADE_HOME, 'events.jsonl'), `${journal.join('\n')}\n`)
      return tade(['status'], env)
        .stdout.split('\n')
        .find((l) => l.includes('fresh'))
    }
    expect(fresh()).toMatch(/^ {2}fresh\s+working\s+waiting on its background command$/)
    // Once nothing is left, it is waiting on you.
    journal.push(line('background_work', { work: [] }))
    expect(fresh()).not.toMatch(/working/)
  })

  it('refuses a Tade Server’s home, saying what reads it, rather than call every task queued', async () => {
    // Pointed at a server's home, it read the `events.jsonl` a personal Tade
    // had left there and knew nothing of boxes: thirty-nine tasks, finished
    // and running alike, drawn `queued   no agent has started`.
    const env = setup()
    writeFileSync(join(env.TADE_HOME, 'events.jsonl'), '')
    await ensureServerFile(env.TADE_HOME)
    const r = tade(['status'], env)
    expect(r.code).toBe(1)
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain(`${env.TADE_HOME} is a Tade Server's home`)
    expect(r.stderr).toContain(`tade server status --home ${env.TADE_HOME}`)
    // Asked for JSON, a look that did not look — never an empty machine.
    const json = tade(['status', '--json'], env)
    expect(json.code).toBe(1)
    const ws = JSON.parse(json.stdout)
    expect(ws.projects).toEqual([])
    expect(ws.warnings[0]).toContain('tade server log')
  })

  it.skipIf(process.getuid?.() === 0)(
    'says a config it may not read is unreadable, not invalid, and exits 1 where invalid exits 2',
    () => {
      const env = setup()
      const path = join(env.TADE_HOME, 'config.yaml')
      chmodSync(path, 0o000)
      const r = tade(['status'], env)
      chmodSync(path, 0o600)
      expect(r.code).toBe(1)
      expect(r.stderr).toContain(`${path}: cannot read it: permission denied (EACCES)`)
      expect(r.stderr).not.toContain('invalid config')
    },
  )

  it('an invalid config exits 2', () => {
    const env = setup()
    writeFileSync(join(env.TADE_HOME, 'config.yaml'), 'projects: nope\n')
    expect(tade(['status'], env).code).toBe(2)
  })
})
