import type { RunResult } from '@tade/core'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import type { TadeLook } from '@tade/workbench/programs'
import { describe, expect, it } from 'vitest'
import { updatesRead, updatesWrite } from '../src/desk-updates.ts'
import { type Interrupted, SelfUpdate, type SelfUpdateOptions } from '../src/self-update.ts'

// A Tade Server updating itself (`self-update.ts`): the one command its
// install says, run with nobody at a terminal, what it printed kept, then the
// server started again onto it and said to everyone using it. Nothing here
// runs npm or touches systemd: the command, the look at the install and the
// restart are stand-ins that write down what they were asked.

const COMMAND = "npm install --global --prefix='/opt/tade-server/node' tade-sh@latest"

function lookAt(version: string, update: TadeLook['update'] = { command: COMMAND }): TadeLook {
  return {
    version,
    from: 'install',
    where: '/opt/tade-server/node/lib/node_modules/tade-sh',
    branch: null,
    commit: null,
    install: {
      manager: 'npm',
      name: 'tade-sh',
      where: '/opt/tade-server/node/lib/node_modules/tade-sh',
      said: 'a global npm package',
    },
    newer: null,
    cannotTell: 'nobody has been asked what is current',
    update,
  }
}

function world(over: Partial<SelfUpdateOptions> & { versions?: string[] } = {}) {
  const lines: EventInput[] = []
  const told: { words: string; to: string | undefined }[] = []
  const ran: string[] = []
  const restarted: string[] = []
  let interrupts: Interrupted[] = []
  let version = over.versions?.[0] ?? '0.9.0'
  let finish: (result: RunResult) => void = () => {}
  const opts: SelfUpdateOptions = {
    append: async (input) => {
      lines.push(input)
      return { ...input, seq: lines.length, ts: '2026-12-24T10:00:00.000Z' } as unknown as TadeEvent
    },
    lastLine: async () => null,
    look: async () => lookAt(version),
    restarter: async () => async () => {
      restarted.push('server')
    },
    restartNode: async () => {
      restarted.push('node')
    },
    restartBy: 'start it again as root',
    interrupts: () => interrupts,
    tell: async (words, to) => {
      told.push({ words, to })
    },
    nameOf: (user) => (user === 'u_1' ? 'the owner' : user),
    run: (command, onOutput) => {
      ran.push(command)
      onOutput('added 1 package\nTADE_TOKEN=supersecretvalue123\n')
      return new Promise((done) => {
        finish = done
      })
    },
    env: { TADE_TOKEN: 'supersecretvalue123' },
    wait: async () => {},
    trouble: () => {},
    ...over,
  }
  return {
    updates: new SelfUpdate(opts),
    lines,
    told,
    ran,
    restarted,
    setVersion: (next: string) => {
      version = next
    },
    setInterrupts: (next: Interrupted[]) => {
      interrupts = next
    },
    finish: (code: number) =>
      finish({
        code,
        stdout: '',
        stderr: code === 0 ? '' : 'npm ERR! EACCES',
        timedOut: false,
        missing: false,
      }),
  }
}

const settle = () => new Promise((done) => setTimeout(done, 0))

describe('a server updating itself', () => {
  it('runs the command its install says, keeps what it printed without a key, then restarts and tells everyone', async () => {
    const w = world()
    const { run, done } = await w.updates.update('u_1')
    expect(run.command).toBe(COMMAND)
    expect(w.ran).toEqual([COMMAND])
    // While it runs, the desk follows its output, the key already taken out.
    const going = await w.updates.state()
    expect(going.running?.output).toContain('added 1 package')
    expect(going.running?.output).not.toContain('supersecretvalue123')
    w.setVersion('0.9.1')
    w.finish(0)
    const said = await done
    await settle()
    expect(said).toContain('Updated the server from Tade 0.9.0 to 0.9.1.')
    const updated = w.lines.find((one) => one.type === 'server_updated')
    expect(updated?.detail).toMatchObject({
      by: 'u_1',
      command: COMMAND,
      from: '0.9.0',
      to: '0.9.1',
      ok: true,
    })
    expect(String(updated?.detail?.output)).not.toContain('supersecretvalue123')
    expect(w.lines.map((one) => one.type)).toEqual(['server_updated', 'server_restarted'])
    // Said to everyone (nobody named), then the node, then the server.
    expect(w.told.at(-1)).toMatchObject({ to: undefined })
    expect(w.told.at(-1)?.words).toContain('starting again onto Tade 0.9.1, asked by the owner')
    expect(w.restarted).toEqual(['node', 'server'])
    expect((await w.updates.state()).last).toMatchObject({ ok: true, to: '0.9.1' })
  })

  it('refuses a second run while one goes, and a restart in the middle of it', async () => {
    const w = world()
    const first = await w.updates.update('u_1')
    await expect(w.updates.update('u_2')).rejects.toThrow('An update is running already')
    await expect(w.updates.restart('u_1')).rejects.toThrow('An update is running')
    expect(w.ran).toHaveLength(1)
    w.finish(0)
    await first.done
  })

  it('restarts nothing where the update failed or moved nothing, and says why to whoever asked', async () => {
    const failed = world()
    const one = await failed.updates.update('u_2')
    failed.finish(243)
    expect(await one.done).toContain('The server’s update failed'.replace('’', "'"))
    expect(failed.restarted).toEqual([])
    expect(failed.told.at(-1)?.to).toBe('u_2')
    expect(failed.lines.find((line) => line.type === 'server_updated')?.detail?.ok).toBe(false)

    const same = world()
    const two = await same.updates.update('u_1')
    same.finish(0)
    expect(await two.done).toContain('moved nothing')
    expect(same.restarted).toEqual([])
  })

  it('says a command that could not even start as a failed update, and restarts nothing', async () => {
    const w = world({
      run: async () => {
        throw new Error('spawn /bin/sh EACCES')
      },
    })
    const { done } = await w.updates.update('u_1')
    expect(await done).toContain('spawn /bin/sh EACCES')
    expect(w.restarted).toEqual([])
    expect((await w.updates.state()).running).toBeNull()
  })

  it('says a command that ran out of time as a failed update, and restarts nothing', async () => {
    const w = world({
      run: async () => ({
        code: 143,
        stdout: 'added 1 package\n',
        stderr: '',
        timedOut: true,
        missing: false,
      }),
    })
    const { done } = await w.updates.update('u_1')
    w.setVersion('0.9.1')
    const said = await done
    await settle()
    expect(said).toContain('ran out of time')
    expect(said).toContain('Nothing restarted')
    expect(w.told.at(-1)).toMatchObject({ to: 'u_1' })
    expect(w.restarted).toEqual([])
    expect(w.lines.map((one) => one.type)).toEqual(['server_updated'])
    expect(w.lines[0]?.detail).toMatchObject({ ok: false, code: 143 })
    expect((await w.updates.state()).running).toBeNull()
  })

  it('says a command nothing answers to as a failed update, and restarts nothing', async () => {
    const w = world({
      run: async () => ({
        code: 127,
        stdout: '',
        stderr: 'sh: npm: not found',
        timedOut: false,
        missing: true,
      }),
    })
    const { done } = await w.updates.update('u_1')
    const said = await done
    expect(said).toContain('exited 127')
    expect(said).toContain('npm: not found')
    expect(w.restarted).toEqual([])
    expect(w.lines[0]?.detail).toMatchObject({ ok: false, code: 127 })
  })

  it('says and writes down a restart that fails after a good update, with how to start it by hand', async () => {
    const troubles: string[] = []
    const w = world({
      restarter: async () => async () => {
        throw new Error('systemctl: Access denied')
      },
      trouble: (message) => troubles.push(message),
    })
    const { done } = await w.updates.update('u_1')
    w.setVersion('0.9.1')
    w.finish(0)
    expect(await done).toContain('Updated the server from Tade 0.9.0 to 0.9.1.')
    await settle()
    await settle()
    const failed = w.told.at(-1)
    expect(failed?.to).toBe('u_1')
    expect(failed?.words).toContain('could not start itself again: systemctl: Access denied')
    expect(failed?.words).toContain('The update to Tade 0.9.1 is on disk')
    expect(failed?.words).toContain('To start it by hand: start it again as root')
    expect(w.lines.map((one) => one.type)).toEqual([
      'server_updated',
      'server_restarted',
      'warning',
    ])
    expect(w.lines[0]?.detail).toMatchObject({ ok: true, to: '0.9.1' })
    expect(String(w.lines[2]?.detail?.message)).toContain('systemctl: Access denied')
    expect(troubles.join('\n')).toContain('could not start itself again')
    // The node was still started again first, and the server may be asked to restart again.
    expect(w.restarted).toEqual(['node'])
    await expect(w.updates.restart('u_1')).resolves.toContain('starting again')
  })

  it('runs nothing where the install says no command, and never one handed in', async () => {
    const w = world({ look: async () => lookAt('0.9.0', { cannot: 'you ran it with npx' }) })
    await expect(w.updates.update('u_1')).rejects.toThrow('you ran it with npx')
    expect(w.ran).toEqual([])
    // The lock is let go: a press after a refusal is answered, not refused as running.
    await expect(w.updates.update('u_1')).rejects.toThrow('you ran it with npx')
  })

  it('refuses a press made on another count of what a restart interrupts, with the list now', async () => {
    const w = world()
    w.setInterrupts([{ kind: 'turn', what: 'the owner’s Tade, mid-answer' }])
    await expect(w.updates.restart('u_1', 0)).rejects.toMatchObject({
      status: 409,
      interrupts: [{ kind: 'turn', what: 'the owner’s Tade, mid-answer' }],
    })
    expect(w.restarted).toEqual([])
    const said = await w.updates.restart('u_1', 1)
    await settle()
    expect(said).toContain('It interrupts the owner’s Tade, mid-answer.')
    expect(w.restarted).toEqual(['server'])
  })

  it('says how to restart by hand where nothing here starts it again', async () => {
    const w = world({ restarter: async () => null })
    expect((await w.updates.state()).restart).toEqual({
      can: false,
      why: 'nothing here starts this server again: start it again as root',
    })
    await expect(w.updates.restart('u_1')).rejects.toThrow('Nothing here starts this server again')
  })
})

describe('Settings › Updates on the desk', () => {
  it('is the owner’s and an admin’s alone, read and press alike', async () => {
    const w = world()
    const member = { user: 'u_3', mayManage: false, updates: w.updates }
    expect((await updatesRead(member)).status).toBe(403)
    expect((await updatesWrite(member, 'update', {})).status).toBe(403)
    expect(w.ran).toEqual([])
    const admin = { user: 'u_2', mayManage: true, updates: w.updates }
    expect((await updatesRead(admin)).status).toBe(200)
    const pressed = await updatesWrite(admin, 'update', { shown: 0 })
    expect(pressed.status).toBe(202)
    expect(w.ran).toEqual([COMMAND])
    // A second press while it runs is refused in words.
    expect(await updatesWrite(admin, 'update', { shown: 0 })).toMatchObject({ status: 409 })
    w.finish(0)
  })

  it('takes no command from the page, and refuses a malformed count', async () => {
    const w = world()
    const admin = { user: 'u_2', mayManage: true, updates: w.updates }
    expect((await updatesWrite(admin, 'restart', { shown: 'two' })).status).toBe(400)
    await updatesWrite(admin, 'update', { command: 'rm -rf /', shown: 0 })
    expect(w.ran).toEqual([COMMAND])
    w.finish(0)
  })
})
