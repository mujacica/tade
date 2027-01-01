import type { OrchestratorTool } from './tools-extension.ts'

// The to-do list: every instruction of the person's and how far its work got, read back, their
// tick on one, and what they put on it for themselves or leave until a time.
//
// Beside `tools-extension.ts` rather than in it, for `tools-notes.ts`'s
// reasons: that file is at its budget, and these two share one boundary.
//
// **The boundary.** Everything on the list but the tick is the journal's —
// asked, working, finished, tested, merged — so nothing here can mark work
// done. The tick says the person looked at the work and it is what they
// wanted, and what they add or put off is theirs too, so all three are refused
// in the window without a line of theirs the journal has them saying lately (`said`): an agent saying its own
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
    'The to-do list: one item for each instruction of theirs, in their words, with every task it was given to (work) and what agents started out of it (followUps), and how far each got: waiting to start, working, stopped, finished or removed, then whether its checks passed (tested), its review merged, and whether the person confirmed it. part says where it stands: look (theirs to look at), working, yours (one they added, with no agent), later (left until a time), agents (started by an agent, asked for by nobody) or done. Use it whenever they ask what they asked for, what is still open, what got lost, or "what was that important thing from earlier"; and when they ask for your own list, which is the union of every project you hear of. Name a project, or a group to have every project in it. Items whose projects are all closed are left out of an aggregate list, with their count said before the JSON; naming a closed project still reads its own. open leaves out what they already confirmed. Nothing on it is kept by anybody: it is read from what happened, so it is never stale.',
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
        item: string('the item’s id, as tade_todos lists it, or any task in its work'),
        confirmed: { type: 'boolean', description: 'false takes the tick back; true unless said' },
        said: string('the person’s own line confirming it, word for word'),
      },
      ['item', 'said'],
    ),
    (p) =>
      rpc('todos/confirm', {
        item: String(p.item ?? p.task ?? ''),
        confirmed: p.confirmed !== false,
        said: String(p.said ?? ''),
      }),
  )

  tool(
    'tade_todo_add',
    'Put a to-do of the person’s own on their list, or a reminder: something they will do themselves, so no agent is started. Use it when they say "remind me on Monday to…", "put … on my list" or "I need to … later". At its time a reminder goes to the top of the list and into their Inbox. Work for an agent is a task, never this. Pass said, the line of theirs that asks for it, word for word: Tade checks it.',
    object(
      {
        words: string('what it is, in their words'),
        at: string(
          'when to remind them, on their own clock, as 2027-01-04T09:00; leave it off for no time',
        ),
        project: string('the project it is about; leave it off for none'),
        said: string('the person’s own line asking for it, word for word'),
      },
      ['words', 'said'],
    ),
    (p) =>
      rpc('todos/add', {
        words: String(p.words ?? ''),
        at: String(p.at ?? ''),
        project: String(p.project ?? ''),
        said: String(p.said ?? ''),
      }),
  )

  tool(
    'tade_todo_later',
    'Leave an item on the to-do list until a time: it goes out of the way, and comes back at the top of the list and in their Inbox. Nothing about its work changes. Only on their word: pass said, the line of theirs that asks for it.',
    object(
      {
        item: string('the item’s id, as tade_todos lists it, or any task in its work'),
        at: string(
          'when it comes back, on their own clock, as 2027-01-04T09:00; leave it off to bring it back now',
        ),
        said: string('the person’s own line asking for it, word for word'),
      },
      ['item', 'said'],
    ),
    (p) =>
      rpc('todos/later', {
        item: String(p.item ?? ''),
        at: String(p.at ?? ''),
        said: String(p.said ?? ''),
      }),
  )

  return tools
}
