import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveCommand } from '@tade/core'
import { quote } from './pipe.ts'

// Where tmux runs, and its lanes with it: this machine, unless the driver is
// handed another place — a box (`drivers/sandbox`), whose tmux this machine
// reaches only by a line that starts a program inside it.
//
// Everything the driver starts goes through `start`: every tmux it asks, the
// client it keeps (`control.ts`), the server it makes (`scope.ts`). What it
// reads of a lane's output is a file `cat` writes there and this machine reads
// at the same path (`folder`). And a process id tmux names is a process this
// machine can look at and signal only where the place is this machine
// (`ownProcesses`): a box's ids are the box's, and the same number here is
// somebody else's process.

/** A program, as this machine starts it to run where the lanes are. */
export interface Started {
  command: string
  args: string[]
  /** The whole environment it is started with. */
  env: Record<string, string>
  cwd?: string
}

export interface TmuxPlace {
  /** How `argv` is started from here to run there, with `env` there. */
  start(argv: readonly string[], env: Record<string, string>): Started
  /** A shell line a terminal of this machine's runs to run `argv` there, on that terminal. */
  line(argv: readonly string[]): string
  /** A lane's program as it is found there, by the lane's environment; null where nothing answers to it. */
  find(command: string, env: Record<string, string>): Promise<string | null>
  /**
   * A folder for the lanes' output files, written there and read here at the
   * same path, made when the first lane needs it. Never one a place's
   * programs could swap a file of this machine's into unseen: the driver
   * reads what is in it as it is, and never follows a link.
   */
  folder(): string
  /** Whether a process id tmux names is one this machine's `/proc` and signals reach. */
  readonly ownProcesses: boolean
}

/** This machine: tmux started as itself, in the environment it is given. */
export const HERE: TmuxPlace = {
  start: (argv, env) => ({ command: argv[0] as string, args: argv.slice(1), env }),
  line: (argv) => quote([...argv]),
  find: async (command, env) => resolveCommand(command, env),
  folder: () => mkdtempSync(join(tmpdir(), 'tade-tmux-')),
  ownProcesses: true,
}
