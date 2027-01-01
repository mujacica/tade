import { once } from 'node:events'
import { type AddressInfo, createServer } from 'node:net'
import { runProgram, WINDOWS_HELPER } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { listeningPorts } from '../src/ports.ts'
import { parseWindowsPs, psSampler } from '../src/proc-table.ts'
import { matchProvider, type Ran } from '../src/processes.ts'

// The looks at processes and ports on Windows, which has no `ps` and no `lsof`: Tade's own program
// answers instead (`native/windows`). What it prints is read on every machine, and asked for on
// Windows, where `.github/workflows/windows.yml` builds it first.

const answered = (stdout: string): Ran => ({ stdout, stderr: '', exitCode: 0, timedOut: false })

describe('what Tade’s Windows program says, read', () => {
  it('reads each process as a group of its own, for Windows has none', () => {
    const line = '812 4 20480 1.5 "C:\\Program Files\\nodejs\\node.exe" 7 8 9 serve.js'
    expect(parseWindowsPs(`${line}\n`)).toEqual([
      expect.objectContaining({ pid: 812, ppid: 4, pgid: 812 }),
    ])
  })

  it('knows Claude Code by its Windows name, quoted or not', () => {
    expect(matchProvider('C:\\Users\\me\\.local\\bin\\claude.exe --resume')).toBe('claude-code')
    expect(matchProvider('"C:\\Users\\A B\\.local\\bin\\claude.exe" -p')).toBe('claude-code')
    expect(matchProvider('notepad.exe C:\\notes\\claude.exe.txt')).toBeNull()
  })

  it('asks it alone for ports, and says when it could not', async () => {
    const asked: string[] = []
    const looked = await listeningPorts([10], {
      windows: true,
      sampled: await psSampler(async () => answered('10 1 0 0.0 sh\n'), true).sample({
        roots: [10],
        now: 0,
      }),
      run: async (command, args) => {
        asked.push([command, ...args].join(' '))
        return { stdout: '', stderr: '', exitCode: undefined, timedOut: false, code: 'ENOENT' }
      },
    })
    expect(asked).toEqual([`${WINDOWS_HELPER} ports`])
    expect(looked.ports).toBeNull()
    expect(looked.warnings.join()).toContain('tade-windows.exe')
  })
})

describe.runIf(process.platform === 'win32')('a look on Windows', () => {
  it('finds this process, its parent and its port', async () => {
    const server = createServer().listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const sampled = await psSampler(undefined, true).sample({
        roots: [process.pid],
        now: Date.now(),
      })
      if ('problem' in sampled) throw new Error(sampled.problem)
      expect(sampled.table.rows).toContainEqual(
        expect.objectContaining({ pid: process.pid, ppid: process.ppid }),
      )
      const { ports, warnings } = await listeningPorts([process.pid])
      expect(warnings).toEqual([])
      expect(ports?.get(process.pid)).toContain((server.address() as AddressInfo).port)
    } finally {
      server.close()
    }
  })

  it('says where a process is', async () => {
    const ran = await runProgram(WINDOWS_HELPER, ['cwd', String(process.pid)])
    const [pid, folder = ''] = ran.stdout.split(/\r?\n/)
    expect(pid).toBe(`p${process.pid}`)
    expect(folder.slice(1).replace(/\\$/, '').toLowerCase()).toBe(process.cwd().toLowerCase())
  })
})
