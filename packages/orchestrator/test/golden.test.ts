import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ConfigSchema, composePrompt, HARNESS_IDS } from '@tade/core'
import { describe, expect, it } from 'vitest'
import tadeTools from '../src/tools-extension.ts'

// What the orchestrator sees before it decides anything: the tools it has and
// the prompt it was given.
//
// Both are recorded here and compared on every run, because a change to either
// changes what the model does, and that is the kind of change that otherwise
// shows up three days later as "it has been weird lately". A diff in review is
// the whole point — run with TADE_UPDATE_GOLDEN=1 to accept one deliberately.

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), 'golden')

function compare(name: string, actual: string): void {
  const path = join(GOLDEN, name)
  if (process.env.TADE_UPDATE_GOLDEN === '1') {
    mkdirSync(GOLDEN, { recursive: true })
    writeFileSync(path, actual)
    return
  }
  let expected: string
  try {
    expected = readFileSync(path, 'utf8')
  } catch {
    throw new Error(`no golden file at ${path} — run with TADE_UPDATE_GOLDEN=1 to record it`)
  }
  expect(actual).toBe(expected)
}

/** The tool surface, as the model is handed it. */
function toolSurface() {
  const tools: Array<{ name: string; description: string; parameters: unknown }> = []
  const saved = process.env.TADE_EXTENSION_TOOLS
  const intake = process.env.TADE_INTAKE
  delete process.env.TADE_EXTENSION_TOOLS
  process.env.TADE_INTAKE = '1'
  try {
    tadeTools({
      registerTool: (tool: { name: string; description: string; parameters: unknown }) => {
        tools.push({ name: tool.name, description: tool.description, parameters: tool.parameters })
      },
    } as never)
  } finally {
    if (saved !== undefined) process.env.TADE_EXTENSION_TOOLS = saved
    if (intake === undefined) delete process.env.TADE_INTAKE
    else process.env.TADE_INTAKE = intake
  }
  return tools.sort((a, b) => a.name.localeCompare(b.name))
}

describe('the tools the orchestrator has', () => {
  it('is exactly this set', () => {
    // Adding or removing a verb changes what Tade can be asked to do.
    expect(toolSurface().map((t) => t.name)).toEqual([
      'tade_agent_account',
      'tade_agent_calls',
      'tade_agent_model',
      'tade_agent_rename',
      'tade_agent_thinking',
      'tade_answer',
      'tade_approvals',
      'tade_approve',
      'tade_ask',
      'tade_ask_withdraw',
      'tade_background',
      'tade_chat_list',
      'tade_chat_open',
      'tade_chat_reopen',
      'tade_deny',
      'tade_document_delete',
      'tade_document_triage',
      'tade_documents',
      'tade_documents_cleanup',
      'tade_done',
      'tade_env_move',
      'tade_inbox',
      'tade_intake',
      'tade_intake_show',
      'tade_limits',
      'tade_logs',
      'tade_machines',
      'tade_notes',
      'tade_notes_retire',
      'tade_orchestrator_model',
      'tade_park',
      'tade_persona_decide',
      'tade_persona_propose',
      'tade_personas',
      'tade_plan',
      'tade_project_close',
      'tade_project_configure',
      'tade_project_open',
      'tade_project_rename',
      'tade_project_reorder',
      'tade_project_sync',
      'tade_proposal_decide',
      'tade_propose_check',
      'tade_propose_skill',
      'tade_queue',
      'tade_queue_change',
      'tade_reload',
      'tade_remember',
      'tade_resume',
      'tade_run_cleanup',
      'tade_run_list',
      'tade_run_start',
      'tade_run_stop',
      'tade_schedule',
      'tade_search_said',
      'tade_server_act',
      'tade_server_read',
      'tade_server_say',
      'tade_servers',
      'tade_setting_change',
      'tade_settings',
      'tade_status',
      'tade_steer',
      'tade_task_bump',
      'tade_task_create',
      'tade_template_dry_run',
      'tade_template_use',
      'tade_templates',
      'tade_terminal_close',
      'tade_terminal_list',
      'tade_terminal_open',
      'tade_terminal_read',
      'tade_terminal_rename',
      'tade_terminal_run',
      'tade_terminal_search',
      'tade_thread',
      'tade_threads',
      'tade_updates',
      'tade_updates_run',
      'tade_watch_change',
      'tade_watches',
      'tade_write_extension',
    ])
  })

  it('has not changed without somebody saying so', () => {
    compare('tools.json', `${JSON.stringify(toolSurface(), null, 2)}\n`)
  })

  it('tells the model what each one is for, not just what it is called', () => {
    for (const tool of toolSurface()) {
      // A one-word description is how a model ends up calling the wrong tool.
      expect(tool.description.length, tool.name).toBeGreaterThan(40)
    }
  })

  it('fits in what a harness shows of a description', () => {
    // Claude Code (2.1.311, measured with a probe server) cuts an MCP tool's
    // description somewhere between 4,000 and 4,100 characters and appends
    // `… [truncated]`, so whatever is past that never reaches the model, and
    // nothing says so. 3,800 leaves room for a harness that cuts a little
    // earlier, and every tool over it is named at once.
    const over = toolSurface()
      .filter((tool) => tool.description.length > 3800)
      .map((tool) => `${tool.name} (${tool.description.length})`)
    expect(over).toEqual([])
  })

  it('names only the harnesses there are', () => {
    // tools-extension.ts may not import the workspace, so the harness ids are
    // written into its descriptions by hand; they listed six gone harnesses
    // and "Pi Durable, on trial" long after durable became the only one.
    const gone = ['claude-code', 'codex', 'opencode', 'grok', 'on trial']
    const surface = JSON.stringify(toolSurface())
    for (const word of gone) expect(surface, word).not.toContain(word)
    for (const name of ['tade_chat_open']) {
      const tool = toolSurface().find((t) => t.name === name)
      if (!tool) throw new Error(`no tool ${name}`)
      const harness = (tool.parameters as { properties: Record<string, { description?: string }> })
        .properties.harness?.description
      for (const id of HARNESS_IDS) expect(harness, name).toContain(id)
    }
  })

  it('says in its own description when it is gated on the person’s own words', () => {
    // The gate itself is in the window, and what a model reads while it is
    // choosing is the description: `tade_project_close` said it only in the
    // parameter, which is a refusal and a wasted turn away from where the
    // model needed it.
    for (const tool of toolSurface()) {
      const properties = (
        tool.parameters as { properties: Record<string, { description?: string }> }
      ).properties
      const said = properties.said?.description ?? ''
      if (!said.includes('Tade checks it against what they actually said')) continue
      expect(tool.description, tool.name).toContain('in their own words')
    }
  })

  it('refuses to accept arguments it does not know', () => {
    for (const tool of toolSurface()) {
      expect((tool.parameters as { additionalProperties: boolean }).additionalProperties).toBe(
        false,
      )
    }
  })
})

describe('the prompt the orchestrator is given', () => {
  const config = ConfigSchema.parse({
    projects: {
      checkout: { root: '/src/checkout', brief: 'Payments. Stripe, Postgres, Node.' },
      search: { root: '/src/search' },
    },
  })

  it('has not changed without somebody saying so', () => {
    const prompt = composePrompt({
      config,
      notes: [
        { text: 'we pin major versions', scope: null, by: 'voice', at: '2026-09-10T10:00:00.000Z' },
        {
          text: 'the staging key rotates on the 1st',
          scope: 'checkout',
          by: 'cli',
          at: '2026-09-11T10:00:00.000Z',
        },
      ],
    })
    compare('prompt.txt', `${prompt}\n`)
  })
})
