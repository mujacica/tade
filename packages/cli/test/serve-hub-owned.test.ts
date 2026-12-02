import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'

// The real binary on a machine whose hub owns the conversation
// (`machine.orchestrator`): it starts no orchestrator, hub reached or not, says
// so where somebody reads it, and does so again when it is started again.
// What is said and sent between two Tades is `app/test/wire/one-owner.test.ts`.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
const started: ChildProcess[] = []
afterEach(() => {
  for (const child of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
})

function serve(home: string, path: string) {
  const child = spawn(process.execPath, [bin, 'serve'], {
    env: { ...process.env, TADE_HOME: home, HOME: home, PATH: `${path}:${process.env.PATH}` },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let err = ''
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })
  started.push(child)
  const exited = new Promise<void>((resolve) => child.on('exit', () => resolve()))
  return { child, err: () => err, exited }
}

async function until(what: () => string, ok: () => boolean): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (ok()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`timed out waiting for ${what()}`)
}

describe('tade serve, where the hub owns the conversation', { timeout: 180_000 }, () => {
  /** A home linked to a hub nothing answers for, and a harness that writes down being started. */
  function home(on: boolean) {
    const repo = mkrepo()
    repo.commit('first')
    const programs = tmp('tade-owned-bin-')
    const ran = join(programs, 'ran.txt')
    for (const name of ['pi', 'ssh']) {
      const says = name === 'pi' ? `echo "$@" >> '${ran}'\n` : ''
      writeFileSync(join(programs, name), `#!/bin/sh\n${says}exit 1\n`, { mode: 0o755 })
    }
    writeFileSync(
      join(repo.home, 'config.yaml'),
      [
        `projects:\n  app:\n    root: ${repo.root}`,
        ...(on ? ['machine:\n  orchestrator: hub'] : []),
        'remotes:\n  vps:\n    ssh: vps\n    tade: tade',
        `    device: ${'a'.repeat(16)}\n    session: ${'a'.repeat(16)}.${'b'.repeat(32)}`,
        `    csrf: ${'c'.repeat(32)}\n    host: localhost:4173`,
        '',
      ].join('\n'),
    )
    return { home: repo.home, programs, ran: () => existsSync(ran) }
  }

  it('starts no orchestrator and says where the conversation is, and the same again', async () => {
    const one = home(true)
    for (const time of ['first', 'again']) {
      const serving = serve(one.home, one.programs)
      await until(
        () => `${time}: said plainly; said: ${serving.err()}`,
        () => serving.err().includes('vps cannot be reached since'),
      )
      if (time === 'first') expect(serving.err()).toContain('vps has everything said here and owns')
      expect(serving.err()).not.toMatch(/orchestrator ready|orchestrator did not start/)
      serving.child.kill('SIGTERM')
      await serving.exited
    }
    expect(one.ran()).toBe(false)
    expect(JSON.parse(readFileSync(join(one.home, 'hub-owner.json'), 'utf8')).hub).toBe('vps')
    // Nothing of a conversation, under any name the exchange would give it.
    expect(readdirSync(one.home)).not.toContain('hub-outbox.jsonl')
  })

  it('starts its own with the switch off', async () => {
    const one = home(false)
    const serving = serve(one.home, one.programs)
    await until(
      () => `its own orchestrator tried; said: ${serving.err()}`,
      () => one.ran() || /orchestrator ready|orchestrator did not start/.test(serving.err()),
    )
    expect(existsSync(join(one.home, 'hub-owner.json'))).toBe(false)
  })
})
