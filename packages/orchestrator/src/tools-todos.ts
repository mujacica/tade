import type { OrchestratorTool } from './tools-extension.ts'

// The to-do list: every piece of work that was asked for and how far it got,
// read back, and the person's tick on one.
//
// Beside `tools-extension.ts` rather than in it, for `tools-notes.ts`'s
// reasons: that file is at its budget, and these two share one boundary.
//
// **The boundary.** Everything on the list but the tick is the journal's —
// asked, working, finished, tested, merged — so nothing here can mark work
// done. The tick says the person looked at the work and it is what they
// wanted, so `tade_todo_confirm` is refused in the window without a line of
// theirs the journal has them saying lately (`said`): an agent saying its own
// work is finished is exactly what the tick is there to be different from.
//
// Like everything pi loads, this file imports nothing from the Tade workspace.

const object = (
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const string = (description: string) => ({ type: 'string', description })

export function todoTools(
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>,
): OrchestratorTool[] {
  const tools: OrchestratorTool[] = []
  const tool = (
    name: string,
    description: string,
    parameters: Record<string, unknown>,
    run: (params: Record<string, unknown>) => Promise<unknown>,
  ): void => {
    tools.push({
      name,
      label: name.replace(/^tade_/, 'tade: ').replace(/_/g, ' '),
      description,
      parameters,
      run,
    })
  }

  tool(
    'tade_todos',
    'The to-do list: every piece of work that was asked for — each task, with the words it was asked in — newest first, and how far each got: asked, working, finished or removed, then whether its checks passed (tested), its review merged, and whether the person confirmed it. Use it whenever they ask what they asked for, what is still open, what got lost, or "what was that important thing from earlier"; and when they ask for your own list, which is the union of every project you hear of. Name a project, or a group to have every project in it. open leaves out what they already confirmed. Nothing on it is kept by anybody: it is read from what happened, so it is never stale.',
    object({
      project: string('a project, or a group for all of its projects; leave it off for every one'),
      open: { type: 'boolean', description: 'only what the person has not confirmed yet' },
    }),
    (p) =>
      rpc('todos/read', {
        ...(p.project ? { project: String(p.project) } : {}),
        ...(p.open === true ? { open: true } : {}),
      }),
  )

  tool(
    'tade_todo_confirm',
    'Tick an item on the to-do list, or take the tick back (confirmed: false). The tick is the person’s: it says they looked at the work and it is what they wanted, which no check, merge or agent can say. So pass said, the line of theirs that confirms it, word for word — Tade checks it against what they actually said and refuses it otherwise — and never tick something because an agent finished it or CI went green.',
    object(
      {
        task: string('the task, as tade_todos lists it'),
        confirmed: { type: 'boolean', description: 'false takes the tick back; true unless said' },
        said: string('the person’s own line confirming it, word for word'),
      },
      ['task', 'said'],
    ),
    (p) =>
      rpc('todos/confirm', {
        task: String(p.task),
        confirmed: p.confirmed !== false,
        said: String(p.said ?? ''),
      }),
  )

  return tools
}
