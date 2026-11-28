import { Command } from 'commander'
import { describe, expect, it, vi } from 'vitest'
import { buildProgram, COMMANDS, commandsFor, run } from '../src/program.ts'

// The window as an install that never finished leaves it: a package it
// imports is not there. Only `app` and `serve` load it, inside their actions,
// so that is where the failure arrives (thrown on reading `App`, because
// vitest wraps whatever a mock's factory throws in an error of its own).
vi.mock('@tade/app/app', () => ({
  get App() {
    throw Object.assign(
      new Error("Cannot find package 'marked' imported from /somewhere/pi-tui/dist/index.js"),
      { code: 'ERR_MODULE_NOT_FOUND' },
    )
  },
}))

// The program loads the command typed and nothing else, so each command's
// module is only paid for by that command. What that rests on is a table of
// names (`COMMANDS`), and a table is right on the day it was written: these
// hold it to what each module actually registers.

const io = { out: () => {}, err: () => {} }

describe('the commands, loaded one at a time', () => {
  it('names every command each module adds, and only those', async () => {
    const everyName = new Set<string>()
    for (const command of COMMANDS) {
      const program = new Command('tade')
      ;(await command.load())(program, io, () => {})
      const added = program.commands.map((one) => one.name())
      expect(added.toSorted(), command.names.join(',')).toEqual([...command.names].toSorted())
      for (const name of added) {
        expect(everyName.has(name), `${name} is listed twice`).toBe(false)
        everyName.add(name)
      }
    }
  }, 60_000)

  it('loads the one typed, the window when none is, and all of them otherwise', () => {
    const names = (args: string[]) => commandsFor(args).flatMap((one) => one.names)
    expect(names(['status', '--json'])).toEqual(['status'])
    expect(names(['logs', 'app/refunds'])).toContain('logs')
    expect(names(['logs', 'app/refunds'])).not.toContain('status')
    expect(names([])).toEqual(['app'])
    expect(names(['--safe'])).toEqual(['app'])
    // A version is the root's own line, and loading the window to print it
    // was most of what the binary costs to start.
    expect(names(['--version'])).toEqual([])
    expect(names(['-V'])).toEqual([])
    // A command's own help is that command's to answer.
    expect(names(['status', '-h'])).toEqual(['status'])
    expect(names(['status', '--json', '--help'])).toEqual(['status'])
    // The root's help lists everything, and a name that is not a command is
    // commander's to answer, which it can only do knowing every one there is.
    expect(commandsFor(['--help'])).toBe(COMMANDS)
    expect(commandsFor(['-h', 'status'])).toBe(COMMANDS)
    expect(commandsFor(['help'])).toBe(COMMANDS)
    expect(commandsFor(['nothing-called-this'])).toBe(COMMANDS)
  })

  it('builds a program with the command typed in it, and not the rest', async () => {
    const program = await buildProgram(io, () => {}, ['status'])
    expect(program.commands.map((one) => one.name())).toEqual(['status'])
  })

  it('hands a dependency the window could not load back to bin.ts, to say in a sentence', async () => {
    const said: string[] = []
    const err = await run(['node', 'tade', 'app'], {
      out: (s) => said.push(s),
      err: (s) => said.push(s),
    }).catch((thrown: unknown) => thrown)
    expect(err).toMatchObject({ code: 'ERR_MODULE_NOT_FOUND' })
    expect(said).toEqual([])
  })
})
