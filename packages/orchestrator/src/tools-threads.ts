import type { OrchestratorTool } from './tools-extension.ts'

// Threads, from the orchestrator (THREADS.md §3.3, §3.5): starting a thread in
// a project's section or a channel, posting into one, making and renaming a
// channel, linking a thread into another place, moving a topic, and filing a
// task into a topic or a channel; and a topic's own agent (THREADS-FLOW.md §4),
// started, brought back and stopped by the topic.
//
// **One model with the window's.** Each is the journal line the Threads
// place's own button writes (`wire/threads.ts`) — `thread_started`,
// `place_made`, `thread_linked`, `thread_moved`, `conversation_attached` — so
// a thread the orchestrator made and one the person made are the same thing,
// and the window refuses here what it refuses there. Filing is a link, never a
// copy: the task's lines stay its own and are drawn where it was filed.
//
// **The boundary is in the window** (`wire/thread-talk.ts`): making or renaming
// a channel takes a line the person said (`CHANNEL_REACH`), checked against the
// journal there. Everything else is the orchestrator's own, and every use is
// said in the main conversation too.
//
// **A thread agent is an agent with no task** (`here/<topic>`): `start` with
// `agent` and `agent` on a topic go to the workbench through `thread/agent`,
// `stop` through `thread/stop` (`host-threads.ts`), so they work by the
// topic's key with nothing kept between the two. It costs like any agent, so
// the orchestrator starts one unasked only when the request says to dig (D3).
//
// Like everything pi loads, this file imports nothing from the Tade workspace:
// `rpc` is handed in.

/** JSON Schema, as `tools-extension.ts` builds one. */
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

/** What `tade_thread` does, as the window takes it. */
export const THREAD_ACTS = [
  'start',
  'post',
  'read',
  'summary',
  'channel',
  'rename',
  'link',
  'move',
  'file',
  'agent',
  'stop',
] as const

/** What `tade_threads` lists. */
export const THREAD_LISTS = ['all', 'agents', 'waiting', 'unread'] as const

export function threadTools(
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>,
): OrchestratorTool[] {
  return [
    {
      name: 'tade_thread',
      label: 'tade: thread',
      description:
        'Threads: one conversation per subject, in a channel — `#general` for what is nobody’s project, or one the person made (`#releases`, `#incidents`). There is no section per project: a project’s task is in a channel only when filed there, and a question to the person is the Inbox’s, never a thread. `start` begins a thread titled `title` in `place` (a channel; left out, #general, or your own first channel where you are one company’s) and, with `text`, posts it there as your first words: use it for a request that belongs to no project — answer it in its own thread — and for anything they want kept apart. `post` says `text` in `thread`. `read` hands back what was said in `thread`, oldest first: a question put to you in a thread already comes with what you have not heard of it, so read one only to look at another. `summary` files `text` as a summary of `thread`, beside its words and never in place of one: when they ask for one (`/summary`), or a thread has grown long. `channel` makes a channel called `name`, for something repeatable or larger that many threads will go in; `rename` renames `thread` to `title`, or a channel `place` to `name`. Making or renaming a channel is refused unless they asked for it — pass their sentence in `said` — or answered yes to your tade_ask naming it; a no or #general to that question refuses it. `link` shows `thread` in another `place` too, never moving it; `move` moves a topic (`topic:…`) to `place` — a task’s thread is linked instead. `file` puts an existing `task` in `into`: a topic, whose conversation it becomes, or a channel it is shown in — a link, never a copy. Every use is said in the main conversation. A topic may have an agent of its own, with no task, no project, no branch and nothing to commit, standing in their home folder unless `cwd` says otherwise and never in a project: `start` with `agent` true starts one in the new thread, told `prompt` first; `agent` starts one on an existing topic, or brings back the one it had, on the same conversation; `stop` stops it, keeping the thread and the conversation. Start one when they ask for an agent ("give me an agent", "open me a claude"), or unasked only when the request says to dig — "look into", "find out", "research" — and otherwise answer yourself or ask: it costs money like any agent, so say which it is (`here/<id>`) and that tade_thread stop ends it. Work in a repository is never a thread agent: it is a task, made with tade_task_create `thread` set to the topic so its agent talks there. Threads are named by key: `task:<project>/<name>`, `topic:<id>`, `finding:<schedule>:<key>`.',
      parameters: object(
        {
          act: { type: 'string', enum: [...THREAD_ACTS], description: 'what to do' },
          thread: string('the thread, by key: task:tade/fix, topic:3f2a91c0'),
          place: string('a channel, as #releases or channel:releases'),
          title: string('for start and rename: what the thread is called'),
          name: string('for channel and rename: what the channel is called'),
          text: string('for post and start: what to say there; for summary: the summary'),
          task: string('for file: the task id, like tade/fix-login'),
          into: string('for file: a topic’s key, or a channel'),
          said: string(
            'for channel and rename of a channel: the person’s own line asking for it, word for word',
          ),
          agent: {
            type: 'boolean',
            description: 'for start: start the thread with an agent of its own in it',
          },
          prompt: string('for start with agent, and agent: what to tell the agent first'),
          harness: string(
            'for start with agent, and agent: which harness it runs in, when not the default',
          ),
          cwd: string(
            'for start with agent, and agent: where it stands, when not their home folder; never inside a project',
          ),
        },
        ['act'],
      ),
      run: (p) => {
        const params: Record<string, unknown> = { act: String(p.act ?? '') }
        for (const key of [
          'thread',
          'place',
          'title',
          'name',
          'text',
          'task',
          'into',
          'said',
          'prompt',
          'harness',
          'cwd',
        ]) {
          if (typeof p[key] === 'string' && p[key] !== '') params[key] = p[key]
        }
        if (p.agent === true) params.agent = true
        // A topic's agent is the workbench's, by the topic: no window needed to start or stop one.
        if (params.act === 'agent') {
          const { act: _, ...rest } = params
          return rpc('thread/agent', rest)
        }
        if (params.act === 'stop') return rpc('thread/stop', { thread: params.thread ?? '' })
        return rpc('threads/act', params)
      },
    },
    {
      name: 'tade_threads',
      label: 'tade: threads',
      description:
        'List the threads, newest first: each one’s key, title, home, unread lines and what waits on the person in it, and the agent it has — a task’s, or a topic’s own thread agent (`here/<id>`), running or stopped. `kind` narrows it: `agents` the threads with an agent of their own, `waiting` those where something waits on the person, `unread` those with lines they have not read. `in` keeps one place’s (a channel as #releases, or a project); `q` keeps those whose title has every word. Use it to find a thread by what it is about before posting in it, and to say which thread agents are running.',
      parameters: object({
        kind: {
          type: 'string',
          enum: [...THREAD_LISTS],
          description: 'which threads; all unless said',
        },
        in: string('only this place’s: a channel as #releases, or a project by name'),
        q: string('only threads whose title has every one of these words'),
      }),
      run: (p) => {
        const params: Record<string, unknown> = {}
        for (const key of ['kind', 'in', 'q']) {
          if (typeof p[key] === 'string' && p[key] !== '') params[key] = p[key]
        }
        return rpc('threads/list', params)
      },
    },
  ]
}
