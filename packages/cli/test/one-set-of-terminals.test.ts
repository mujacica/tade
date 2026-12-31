import { writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { ToolHost } from '@tade/orchestrator'
import type { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { COOKIE, freePort, paired, sendTo } from '../../app/test/wire/away-harness.ts'
import {
  type FakeTerminal,
  type Repo,
  screenOf,
  until,
  windowUnderTest,
} from '../../app/test/wire/harness.ts'
import { call } from '../../orchestrator/test/host-harness.ts'

// One set of terminals per machine, through each of its three doors at once:
// the window's row of tabs, a paired device's `/api/shells`, and the socket the
// orchestrator's `tade_terminal_*` tools call. Whatever opens one, all three
// list it; whatever closes it, it is gone from all three.

interface Row {
  id: string
  since: number
  name: string
  project: string
  agent: boolean
}

describe('one set of terminals', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: Repo
  let home: string
  let tools: ToolHost | null = null
  const { start } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    repo = wired.repo
    home = wired.home
  })
  afterEach(async () => {
    await tools?.close()
    tools = null
  })

  /** The lower pane's row of tabs, as drawn. */
  const tabs = () =>
    screenOf(terminal.written).find((row) => row.includes('orchestrator') && row.includes('━')) ??
    ''

  /** The window, the away view on it, and the orchestrator's tools: one machine. */
  async function machine() {
    const port = await freePort()
    const web = `surfaces:\n  web:\n    port: ${port}\n    enabled: true\n    network: false\n    acting: true\n`
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n${web}`)
    await paired(home, port)
    terminal.columns = 160
    await start({
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        surfaces: { web: { port, enabled: true, network: false, acting: true } },
      }),
    })
    const path = join(home, 'tools.sock')
    tools = await ToolHost.listen({ tade: client, path })
    let keys = 0
    const listed = (): Promise<Row[]> =>
      new Promise((done, failed) => {
        const headers = { host: `127.0.0.1:${port}`, cookie: COOKIE }
        const asked = request({ host: '127.0.0.1', port, path: '/api/shells', headers }, (res) => {
          let said = ''
          res.on('data', (chunk) => {
            said += chunk
          })
          res.on('end', () => {
            const { shells } = JSON.parse(said) as { shells: Row[] }
            done(shells.filter((one) => !one.agent))
          })
        })
        asked.on('error', failed)
        asked.end()
      })
    return {
      away: {
        listed,
        act: async (act: Record<string, unknown>) => {
          keys += 1
          const key = `terminals-${String(keys).padStart(8, '0')}`
          const answer = await sendTo(port, '/api/shell/act', { key, act })
          expect(answer.status, JSON.stringify(answer.body)).toBe(200)
          return String(answer.body.rev)
        },
        named: async (name: string) => {
          const row = (await listed()).find((one) => one.name === name)
          if (row === undefined) throw new Error(`the away view lists no ${name}`)
          return { id: row.id, since: row.since }
        },
      },
      tool: async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
        const answer = await call(path, method, params)
        if (answer.error) throw new Error(answer.error.message)
        return answer.result as T
      },
    }
  }

  it('opened from away is a tab in the window, and the orchestrator reads, types into and closes it', async () => {
    const { away, tool } = await machine()
    await away.act({ do: 'open', project: 'app', task: '', cols: 80, rows: 12 })
    await until('its tab in the window', () => tabs().includes('terminal 1'))
    expect(await tool('terminal/list')).toMatchObject([
      { id: 'app/terminals/1', name: 'terminal 1' },
    ])

    await away.act({ do: 'rename', ...(await away.named('terminal 1')), name: 'deploys' })
    await until('its new name in the window', () => tabs().includes('deploys'))

    await tool('terminal/run', { terminal: 'deploys', command: 'echo typed-by-"tade"' })
    const late = Date.now() + 30_000
    let shown = ''
    while (!shown.includes('typed-by-tade') && Date.now() < late)
      shown = String(await tool('terminal/read', { terminal: 'deploys' }))
    expect(shown).toContain('typed-by-tade')

    await tool('terminal/close', { terminal: 'deploys' })
    await until('its tab gone', () => !tabs().includes('deploys'))
    expect(await away.listed()).toEqual([])
  })

  it('opened by the orchestrator is a tab in the window and listed away, which renames and closes it', async () => {
    const { away, tool } = await machine()
    await tool('terminal/open', { project: 'app', name: 'server' })
    await until('its tab in the window', () => tabs().includes('server'))
    const row = await away.named('server')

    await tool('terminal/rename', { terminal: 'server', name: 'logs' })
    expect(await away.named('logs')).toEqual(row)
    await until('its new name in the window', () => tabs().includes('logs'))

    await away.act({ do: 'close', ...row })
    await until('its tab gone', () => !tabs().includes('logs'))
    expect(await tool('terminal/list')).toEqual([])
  })

  it('opened in the window is listed away and by the orchestrator, and closed in the window is gone from both', async () => {
    const { away, tool } = await machine()
    // ctrl+t, as a person presses it.
    terminal.press('\x14')
    await until('its tab', () => tabs().includes('terminal 1'))
    const row = await away.named('terminal 1')
    expect(await tool('terminal/list')).toMatchObject([{ id: row.id }])

    const at = screenOf(terminal.written).findIndex((line) => line === tabs())
    const col = tabs().indexOf('×', tabs().indexOf('terminal 1'))
    terminal.press(`\x1b[<0;${col + 1};${at + 1}M`)
    terminal.press(`\x1b[<0;${col + 1};${at + 1}m`)
    await until('its tab gone', () => !tabs().includes('terminal 1'))
    expect(await away.listed()).toEqual([])
    expect(await tool('terminal/list')).toEqual([])
  })

  it('opened from an agent’s page is one of the same set, started where that agent works', async () => {
    const { away, tool } = await machine()
    const task = await client.createTask({
      project: 'app',
      slug: 'ledger-totals',
      intent: 'totals',
    })
    await until('the window to know the task', () =>
      screenOf(terminal.written).some((row) => row.includes('ledger-totals')),
    )
    await away.act({ do: 'open', project: 'app', task: task.id, cols: 80, rows: 12 })
    const [listed] = await tool<{ id: string; name: string; cwd: string }[]>('terminal/list')
    expect(listed?.id).toBe('app/terminals/1')
    expect(listed?.cwd).toBe(task.worktree)
    await until('its tab in the window', () => tabs().includes(listed?.name ?? 'no name'))
  })
})
