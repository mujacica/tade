import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { declarationProblems, installWith } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  listAgentProcesses,
  matchProvider,
  PROCESSES_PROGRAMS,
  problemWith,
  type Ran,
} from '../src/processes.ts'

// The process scan, with the programs it shells out to answered by a table.
//
// What is under test is the half that only shows up on a machine under load:
// that a probe which ran out of time is told apart from one that is not
// installed, and that neither of them is reported as "no agent is running".

const answered = (stdout: string): Ran => ({ stdout, stderr: '', exitCode: 0, timedOut: false })

/**
 * `pid ppid args` lines as the one `ps` the look runs prints them
 * (`PS_ARGS`: pid, ppid, pgid, rss, pcpu, args), the extra columns nought.
 */
const ps = (lines: string): Ran =>
  answered(lines.replace(/^(\s*\d+\s+\d+)\s/gm, (_, ids: string) => `${ids} 0 0 0.0 `))

const timedOut: Ran = { stdout: '', stderr: '', exitCode: undefined, timedOut: true }

const notInstalled: Ran = {
  stdout: '',
  stderr: '',
  exitCode: undefined,
  timedOut: false,
  code: 'ENOENT',
}

/** A `ps` with one agent in it, and an `lsof` that places it. */
function scripted(pid: number) {
  return async (command: string): Promise<Ran> =>
    command === 'ps'
      ? ps(`  ${pid} 1 /usr/local/bin/claude --resume\n  1 0 /sbin/launchd\n`)
      : answered(`p${pid}\nn/Users/me/shop\n`)
}

/**
 * A `ps` holding an agent and whatever tool servers are said to be beside it:
 * `pid ppid args`, which is the shape the scan reads.
 */
function withServers(agent: number, servers: Array<{ pid: number; parent: number }>) {
  const rows = [
    `  ${agent} 1 /usr/local/bin/claude --resume --mcp-config /h/.tade/runs/claude/abc123def456/mcp.json`,
    '  1 0 /sbin/launchd',
    ...servers.map(
      (one) =>
        `  ${one.pid} ${one.parent} /usr/bin/node /opt/tade/packages/harnesses/claude/src/mcp.ts`,
    ),
  ]
  return async (command: string): Promise<Ran> =>
    command === 'ps' ? ps(`${rows.join('\n')}\n`) : answered(`p${agent}\nn/Users/me/shop\n`)
}

describe('why a probe came back with nothing', () => {
  it('tells not installed, failed and timed out apart, and says which', () => {
    expect(problemWith('ps', notInstalled)).toBe('there is no ps on this machine')
    expect(problemWith('ps', { ...answered(''), exitCode: 1, stderr: 'ps: illegal option' })).toBe(
      'ps exited 1: ps: illegal option',
    )
    expect(problemWith('ps', timedOut)).toMatch(/took longer than 10s.*busy machine/)
    expect(problemWith('ps', answered('1 claude'))).toBeNull()
  })

  it('never calls a program unavailable when it is installed and working', () => {
    // The sentence this replaces said `ps unavailable` about the one case
    // where ps is sitting in /bin answering everybody else.
    expect(problemWith('ps', timedOut)).not.toMatch(/unavailable|no ps/)
  })
})

describe('scanning for agents', () => {
  it('finds a provider and where it is running', async () => {
    const found = await listAgentProcesses({ run: scripted(process.pid) })
    expect(found.warnings).toEqual([])
    expect(found.processes.map((one) => ({ pid: one.pid, provider: one.provider }))).toEqual([
      { pid: process.pid, provider: 'claude-code' },
    ])
    // Where it is comes from `/proc` or from lsof depending on the machine, so
    // what is asserted is that it was placed at all: a process nobody could
    // place is dropped, and a dropped process is an agent that looks stopped.
    expect(found.processes[0]?.cwd).toBeTruthy()
  })

  it('a scan that ran out of time is a busy machine, not an absence of agents', async () => {
    const before = await listAgentProcesses({ run: scripted(process.pid) })
    expect(before.processes.length).toBe(1)

    const late = await listAgentProcesses({ run: async () => timedOut })
    // The whole point. Answering `[]` here is what made the window say nothing
    // was running on the one kind of machine where everything was.
    expect(late.processes).toEqual(before.processes)
    expect(late.warnings).toEqual([
      expect.stringMatching(/ps took longer than 10s.*what the last scan found/),
    ])
  })

  it('keeps nothing from the last scan that has since gone', async () => {
    const child = spawn('sleep', ['30'], { stdio: 'ignore' })
    await once(child, 'spawn')
    const seen = await listAgentProcesses({ run: scripted(child.pid ?? 0) })
    expect(seen.processes.map((one) => one.pid)).toEqual([child.pid])

    child.kill('SIGKILL')
    await once(child, 'exit')
    const late = await listAgentProcesses({ run: async () => timedOut })
    // A process that has gone is not evidence that anything is alive, however
    // recently it was seen — so the stale answer is empty, and says the
    // shorter sentence rather than claiming it has something.
    expect(late.processes).toEqual([])
    expect(late.warnings).toEqual([expect.stringMatching(/ps took longer than 10s/)])
    expect(late.warnings[0]).not.toMatch(/last scan found/)
  })

  it('says a machine with no ps in its own words', async () => {
    const missing = await listAgentProcesses({ run: async () => notInstalled })
    expect(missing.processes).toEqual([])
    expect(missing.warnings).toEqual([
      'process scan could not look: there is no ps on this machine',
    ])
  })

  it('declares the ps it runs, so a box without procps is told how to get it', async () => {
    const commands: string[] = []
    await listAgentProcesses({
      run: async (command) => {
        commands.push(command)
        return answered('')
      },
    })
    expect(commands).toEqual(['ps'])
    expect(PROCESSES_PROGRAMS.map((program) => program.command)).toEqual(['ps'])
    const [ps] = PROCESSES_PROGRAMS
    expect(ps).toMatchObject({ optional: true })
    expect(declarationProblems(PROCESSES_PROGRAMS)).toEqual([])
    // Debian and Ubuntu call the package procps, Fedora procps-ng.
    expect(installWith(ps?.install, { platform: 'linux', managers: ['apt-get'] })).toEqual({
      command: 'sudo apt-get update && sudo apt-get install -y procps',
    })
    expect(installWith(ps?.install, { platform: 'linux', managers: ['dnf'], root: true })).toEqual({
      command: 'dnf install -y procps-ng',
    })
    // Never a Linux line said to a Mac, which has its own.
    expect(installWith(ps?.install, { platform: 'darwin', managers: ['brew'] })).toEqual({
      cannot: 'macOS ships with it',
    })
  })

  it('reads a provider out of a command line, and nothing else as one', () => {
    expect(matchProvider('/usr/local/bin/claude --resume')).toBe('claude-code')
    expect(matchProvider('node /x/codex')).toBe('codex')
    expect(matchProvider('vim claudette.ts')).toBeNull()
    expect(matchProvider('grok -r 0a1b2c3d-0000-5000-8000-000000000000')).toBe('grok')
    expect(matchProvider('/Users/me/.grok/downloads/grok-macos-aarch64 -s x')).toBe('grok')
    expect(matchProvider('claude --name Grok harness')).toBe('claude-code')
    expect(matchProvider('node /x/harnesses/grok/src/mcp.ts')).toBeNull()
  })
})

describe('Tade’s own tool servers, found on the same pass', () => {
  it('counts the one beside each agent, and never the agent itself', async () => {
    // The server's command line names the harness package, so a scan that
    // matched providers first would read it as a second Claude Code.
    const found = await listAgentProcesses({
      run: withServers(process.pid, [{ pid: process.pid, parent: process.pid }]),
    })
    expect(found.servers).toEqual({ looked: true, alive: 1 })
    expect(found.processes.map((one) => one.provider)).toEqual(['claude-code'])
  })

  it('does not count one whose agent has gone, which is what makes a count honest', async () => {
    // A server left behind is reparented away from any harness. Counted, it
    // would prop the figure up with a process nobody is using — and the lamp
    // would read green while an agent sat there with dead tools.
    const found = await listAgentProcesses({
      run: withServers(process.pid, [{ pid: process.pid, parent: 1 }]),
    })
    expect(found.servers).toEqual({ looked: true, alive: 0 })
  })

  it('counts the ACP tools server beside whichever agent started it, OpenCode included', async () => {
    // An ACP agent and an OpenCode lane are handed `harnesses/acp/src/tools.ts`
    // rather than an `mcp.ts`, and their agents are not ones the scan adopts —
    // so neither the program nor its parent was being recognised, and every
    // such lane read as one whose tools had gone.
    const rows = [
      '  1 0 /sbin/launchd',
      '  700 1 /bin/zsh -l',
      '  701 700 gemini --acp',
      '  702 701 /usr/bin/node /opt/tade/packages/harnesses/acp/src/tools.ts',
      '  800 700 /Users/me/.opencode/bin/opencode --standalone',
      '  801 800 /usr/bin/node /opt/tade/packages/harnesses/acp/src/tools.ts',
      // Left behind on Linux: reparented to the user's subreaper, not to pid 1.
      '  900 1 /lib/systemd/systemd --user',
      '  901 900 /usr/bin/node /opt/tade/packages/harnesses/acp/src/tools.ts',
      '  902 1 /usr/bin/node /opt/tade/packages/harnesses/claude/src/mcp.ts',
    ]
    const found = await listAgentProcesses({
      run: async (command) => (command === 'ps' ? ps(`${rows.join('\n')}\n`) : answered('')),
    })
    expect(found.servers).toEqual({ looked: true, alive: 2 })
    expect(found.processes).toEqual([])
  })

  it('says it could not look rather than saying none are alive', async () => {
    // Nought from a scan that never answered, read as "they have all gone", is
    // the one wrong answer that matters: four agents running a suite at once is
    // what makes `ps` slow, and that is exactly when it would fire.
    const seen = await listAgentProcesses({
      run: withServers(process.pid, [{ pid: process.pid, parent: process.pid }]),
    })
    expect(seen.servers.alive).toBe(1)
    const late = await listAgentProcesses({ run: async () => timedOut })
    // `looked` stays true because what is reported is evidence, not a guess:
    // every pid left in it was signalled just now.
    expect(late.servers).toEqual({ looked: true, alive: 1 })

    const missing = await listAgentProcesses({ run: async () => notInstalled })
    expect(missing.servers.looked).toBe(true)
  })
})
