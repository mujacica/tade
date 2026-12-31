import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PRICES_TAKEN } from '@tade/core'
import { Workbench } from '@tade/workbench'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

let window: Workbench | null = null

afterEach(async () => {
  await window?.close().catch(() => {})
  window = null
})

it('says what today cost while a window has the home open', async () => {
  const home = tmp('tade-cli-spend-')
  // A window is open: it holds the home, and asking a question must not need it.
  window = await Workbench.open({ home })
  await window.log.append({
    type: 'usage',
    task: 'app/refunds',
    detail: { model: 'claude-opus-5', tokens: 1_200, usd: 0.42 },
  })
  // A run that has not ended is still running, and still counting.
  await window.log.append({
    type: 'run_started',
    task: 'app/refunds',
    run: 'app/refunds/agent',
    detail: { model: 'claude-opus-5' },
  })
  const result = await new Promise<{ code: number | null; stdout: string }>((resolve) => {
    const child = spawn(process.execPath, [bin, 'spend', '--json'], {
      env: { ...process.env, TADE_HOME: home, HOME: home },
    })
    let stdout = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.on('exit', (code) => resolve({ code, stdout }))
  })
  expect(result.code).toBe(0)
  const report = JSON.parse(result.stdout) as {
    total: { usd: number; tokens: number }
    runtime: { total: { runs: number; running: boolean }; byTask: Record<string, { ms: number }> }
  }
  expect(report.total).toMatchObject({ usd: 0.42, tokens: 1_200 })
  expect(report.runtime.total).toMatchObject({ runs: 1, running: true })
  expect(report.runtime.byTask['app/refunds']?.ms).toBeGreaterThanOrEqual(0)
}, 30_000)

it('groups what it cost by harness, sign-in and provider, and says which money is which', async () => {
  const home = tmp('tade-cli-spend-by-')
  window = await Workbench.open({ home })
  // One model reached three ways, in two harnesses, on three kinds of money:
  // a plan, an API key, and a router priced against a catalog.
  await window.log.append({
    type: 'usage',
    task: 'app/refunds',
    run: 'app/refunds/agent',
    detail: {
      model: 'claude-opus-5',
      tokens: 1_000,
      usd: 954.51,
      priced: 'estimate',
      harness: 'claude-code',
      // What the route wished for, beside a harness that cannot reach it.
      provider: 'openrouter',
    },
  })
  await window.log.append({
    type: 'usage',
    task: 'app/billing',
    run: 'app/billing/agent',
    detail: {
      model: 'claude-opus-5',
      tokens: 500,
      usd: 0.4,
      priced: 'estimate',
      harness: 'claude-code',
      account: 'billed',
    },
  })
  await window.log.append({
    type: 'usage',
    task: 'app/search',
    run: 'app/search/agent',
    detail: {
      model: 'anthropic/claude-opus-5',
      tokens: 2_000,
      usd: 1.1,
      priced: 'exact',
      harness: 'pi',
      account: 'work',
      provider: 'anthropic',
    },
  })
  // Codex counts tokens and prices none of them, and this one is on an API
  // key: billed per token, with nobody who ran it able to say what it cost.
  await window.log.append({
    type: 'usage',
    task: 'app/logs',
    run: 'app/logs/agent',
    detail: {
      model: 'gpt-5.3-codex',
      input: 1_000_000,
      tokens: 1_000_000,
      usd: 0,
      priced: 'none',
      harness: 'codex',
      account: 'work',
    },
  })
  await window.log.append({
    type: 'usage',
    task: 'app/queue',
    run: 'app/queue/agent',
    detail: {
      model: 'openrouter/anthropic/claude-opus-5',
      tokens: 3_000,
      usd: 0.5,
      priced: 'exact',
      harness: 'pi',
      provider: 'openrouter',
    },
  })
  const result = await new Promise<{ code: number | null; stdout: string }>((resolve) => {
    const child = spawn(process.execPath, [bin, 'spend'], {
      env: { ...process.env, TADE_HOME: home, HOME: home },
    })
    let stdout = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.on('exit', (code) => resolve({ code, stdout }))
  })
  expect(result.code).toBe(0)
  // Never by harness: there is one, and it is Tade's business.
  expect(result.stdout).not.toContain('by harness')
  expect(result.stdout).toContain('by sign-in')
  expect(result.stdout).toContain('@work')
  expect(result.stdout).toContain('your own sign-in')
  expect(result.stdout).not.toMatch(/(claude-code|pi)@/)
  expect(result.stdout).toContain('by provider')
  // Claude Code reaches Anthropic and no router, whatever the route wished
  // for, so both its turns are Anthropic's; pi is the harness that really
  // routes, and the one recorded against it stands.
  expect(result.stdout).toMatch(/anthropic\s+\$1\.50\s+4k tokens/)
  expect(result.stdout).toMatch(/openrouter\s+\$0\.50\s+3k tokens/)
  // A plan charges a flat fee, so its $954 is tokens and hours and no money;
  // the API key's estimate is a bill somebody gets, and is counted and marked.
  expect(result.stdout).not.toContain('954')
  expect(result.stdout).toContain('$1.60 priced by the harness, $0.40 estimated')
  // And the third kind: a rate off a published page, named apart from both and
  // carrying the day it was taken, because a price is a fact with a date on it.
  expect(result.stdout).toContain(`$1.75 at list prices of ${PRICES_TAKEN}`)
  // Filed under the provider the harness declares, not under a guess at one.
  expect(result.stdout).toMatch(/openai\s+\$1\.75\s+1\.0M tokens/)
  // And that the figure does not cover everything under it. Claude Code's own
  // sign-in has no price per turn at all, so its thousand tokens are effort
  // this total says nothing about — and a figure missing an agent's cost is
  // worse than one marked incomplete.
  expect(result.stdout).toContain('1k of these tokens nothing here could price')
}, 30_000)

it('says what a plan’s own turns would have cost, and that nobody is billed it', async () => {
  const home = tmp('tade-cli-spend-plan-')
  window = await Workbench.open({ home })
  // Claude Code on its own sign-in: a subscription, so tokens broken down by
  // kind and no money at all. Two million input tokens of claude-opus-5 at $5
  // per million, and a million cache reads at a tenth of that.
  await window.log.append({
    type: 'usage',
    task: 'app/refunds',
    run: 'app/refunds/agent',
    detail: {
      model: 'claude-opus-5',
      harness: 'claude-code',
      priced: 'none',
      input: 2_000_000,
      output: 0,
      cacheRead: 1_000_000,
      cacheWrite: 0,
      tokens: 3_000_000,
      usd: 0,
    },
  })
  const result = await new Promise<{ code: number | null; stdout: string }>((resolve) => {
    const child = spawn(process.execPath, [bin, 'spend'], {
      env: { ...process.env, TADE_HOME: home, HOME: home },
    })
    let stdout = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.on('exit', (code) => resolve({ code, stdout }))
  })
  expect(result.code).toBe(0)
  // The money column is still empty: a plan has no price per turn.
  expect(result.stdout).toContain('no prices reported')
  // And the figure beside it, with the day the rates were read off the page,
  // said plainly as what it is — because somebody asked in full here.
  expect(result.stdout).toContain(
    `a plan's own turns would have cost $10.50 at list prices of ${PRICES_TAKEN}`,
  )
  expect(result.stdout).toContain('nobody is billed that and no figure above holds it')
}, 30_000)

it('says how close each plan ran to its ceiling, out of what was written down as turns ended', async () => {
  const home = tmp('tade-cli-spend-peak-')
  window = await Workbench.open({ home })
  const now = Date.now()
  const later = now + 3_600_000
  await window.log.append({
    type: 'usage',
    task: 'app/refunds',
    run: 'app/refunds/agent',
    detail: { model: 'claude-opus-5', harness: 'claude-code', tokens: 1_000, usd: 0 },
  })
  // The orchestrator's own turn: no task, and the plan it came out of.
  await window.log.append({
    type: 'usage',
    task: null,
    detail: {
      by: 'orchestrator',
      model: 'claude-opus-5',
      harness: 'durable',
      account: 'work',
      tokens: 7_000,
      usd: 0,
    },
  })
  // Two turns on one sign-in: the five-hour window filled from 40% to 93%.
  for (const used of [40, 93]) {
    await window.log.append({
      type: 'plan_said',
      task: 'app/refunds',
      run: 'app/refunds/agent',
      detail: {
        at: now,
        windows: [
          { minutes: 300, used, resetsAt: later },
          { minutes: 10_080, used: 20, resetsAt: later },
        ],
        harness: 'claude-code',
      },
    })
  }
  const spend = (args: string[]) =>
    new Promise<{ code: number | null; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [bin, 'spend', ...args], {
        env: { ...process.env, TADE_HOME: home, HOME: home },
      })
      let stdout = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk
      })
      child.on('exit', (code) => resolve({ code, stdout }))
    })
  const said = await spend([])
  expect(said.code).toBe(0)
  expect(said.stdout).toMatch(/^ {2}orchestrator\s.*7k tokens/m)
  expect(said.stdout).not.toContain('elsewhere')
  expect(said.stdout).toMatch(/@work\s.*7k tokens/)
  expect(said.stdout).toContain('plans, the fullest each window was seen as a turn ended')
  expect(said.stdout).toMatch(/your own sign-in\s+5h\s+93%\s+just now\s+← tight/)
  expect(said.stdout).toMatch(/your own sign-in\s+7d\s+20%\s+just now\n/)
  // Never a dollar beside it: a share of a window is not money.
  expect(said.stdout).not.toMatch(/93%.*\$/)
  const json = await spend(['--json'])
  const report = JSON.parse(json.stdout) as { plans: { label: string; used: number }[] }
  expect(report.plans.map(({ label, used }) => ({ label, used }))).toEqual([
    { label: '5h', used: 93 },
    { label: '7d', used: 20 },
  ])
}, 30_000)

it('says where each sign-in stands now out of its last reading, a window that reset as reset', async () => {
  const home = tmp('tade-cli-spend-last-')
  window = await Workbench.open({ home })
  const now = Date.now()
  // Said two hours ago, and nothing since: the conversation that heard it is over.
  const said = now - 2 * 3_600_000
  await window.log.append({
    type: 'plan_said',
    task: 'app/refunds',
    run: 'app/refunds/agent',
    detail: {
      at: said,
      windows: [
        // The five hours ran out an hour ago; the week is still running.
        { minutes: 300, used: 93, resetsAt: now - 3_600_000 },
        { minutes: 10_080, used: 41, resetsAt: now + 3 * 86_400_000 + 3_600_000 },
      ],
      harness: 'durable',
    },
  })
  const spend = (args: string[]) =>
    new Promise<{ code: number | null; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [bin, 'spend', ...args], {
        env: { ...process.env, TADE_HOME: home, HOME: home },
      })
      let stdout = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk
      })
      child.on('exit', (code) => resolve({ code, stdout }))
    })
  // Nothing ran today, which is exactly when the last reading is all there is.
  const out = await spend([])
  expect(out.code).toBe(0)
  expect(out.stdout).toContain('nothing spent or run today')
  expect(out.stdout).toContain('plans now, as each sign-in last said')
  // At least what it said, with how old the saying is — never as fresh.
  expect(out.stdout).toMatch(/your own sign-in\s+7d\s+≥41%\s+resets in 3d[^\n]*recalled 2h ago/)
  // And the window that started over is reset, never its old 93%.
  expect(out.stdout).toMatch(/\s+5h\s+reset 1h ago/)
  expect(out.stdout).not.toContain('93%')
  const json = await spend(['--json'])
  const report = JSON.parse(json.stdout) as {
    lastSaid: {
      harness: string
      at: number
      remembered?: boolean
      windows: { label: string; used: number }[]
      reset?: { label: string }[]
    }[]
  }
  expect(report.lastSaid).toHaveLength(1)
  expect(report.lastSaid[0]).toMatchObject({ harness: 'durable', at: said, remembered: true })
  expect(report.lastSaid[0]?.windows.map(({ label, used }) => ({ label, used }))).toEqual([
    { label: '7d', used: 41 },
  ])
  expect(report.lastSaid[0]?.reset?.map(({ label }) => label)).toEqual(['5h'])
}, 30_000)
