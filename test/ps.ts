import { WINDOWS_HELPER } from '../packages/core/src/windows-helper.ts'

// Every process on this machine, for the suite's own cleaning up: `ps`, and on
// Windows, which has none, Tade's own program (`native/windows`).

const WINDOWS = process.platform === 'win32'

export const PS: readonly [command: string, args: readonly string[]] = WINDOWS
  ? [WINDOWS_HELPER, ['ps']]
  : ['ps', ['-A', '-ww', '-o', 'pid=,ppid=,command=']]

export interface Listed {
  pid: number
  parent: number
  /** Without the quotes Windows puts round a path that has a space in it. */
  command: string
}

/** What `PS` printed, read. */
export function listedIn(stdout: string, windows = WINDOWS): Listed[] {
  const line = windows ? /^(\d+) (\d+) \d+ [\d.]+ (.*)$/ : /^\s*(\d+)\s+(\d+)\s+(.*)$/
  return stdout.split(/\r?\n/).flatMap((one) => {
    const at = line.exec(one)
    if (!at) return []
    const command = at[3] ?? ''
    return [
      {
        pid: Number(at[1]),
        parent: Number(at[2]),
        command: windows ? command.replaceAll('"', '') : command,
      },
    ]
  })
}
