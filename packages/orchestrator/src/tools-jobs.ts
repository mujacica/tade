import type { OrchestratorTool } from './tools-extension.ts'

// Background jobs, from the orchestrator: a long command or a helper agent
// left running so its turn can end, told back when it is done.
//
// The person's words, on 26 Dec 2026: "Very often orchestrator runs a command
// that takes long and everything else stops." Its own `bash` holds the turn
// until the command ends, and nothing the person says is answered meanwhile;
// this does not.
//
// Like everything pi loads, this file imports nothing from the Tade workspace:
// `rpc` is handed in.

/** What `tade_background` does. */
export const BACKGROUND_ACTS = ['start', 'stop', 'list'] as const

const string = (description: string) => ({ type: 'string', description })

export function jobTools(
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>,
): OrchestratorTool[] {
  return [
    {
      name: 'tade_background',
      label: 'tade: background',
      description:
        'Run something without holding your turn, and be told when it is done. Reach for it instead of bash whenever a command may take more than about half a minute — a build, a test suite, a large search, `du` over a big folder, a download — and instead of digging yourself when the person asks you to find something out on this machine ("find what filled the disk", "why is the fan on"). `start` with `kind` `command` runs `command` in `cwd` (their home folder unless said) under a time limit (`minutes`, at most the setting, 30 minutes unless changed); with `kind` `helper` it sends a helper agent with `prompt` — no task, no branch, nothing to commit, a thread of its own in #tade-here, costing like any agent — and you are told its findings when its turn ends. `what` is a few words for whoever watches: it is the line in their footer and on their phone. It answers at once with the job\'s id; end your turn and carry on with the person — you are told how it ended and the end of what it printed, or what the helper found, in a message of its own. `stop` ends one by `job`; `list` says which are running (`all` true for the recent ended ones too). At most a few run at once (orchestrator.background.most, 4 unless changed): past it this is refused, and you wait or stop one. A job is stopped, and you are told why, past its time limit, past 8 GB of memory, writing faster than 200 MB a second, or reading outside the home folder\'s projects — never point one at / , /Volumes or ~/Library/CloudStorage; search a project, or ~ with those left out. Every job ends when Tade closes. A change to a repository is never a job: it is a task (tade_task_create).',
      parameters: {
        type: 'object',
        properties: {
          act: { type: 'string', enum: [...BACKGROUND_ACTS], description: 'what to do' },
          kind: {
            type: 'string',
            enum: ['command', 'helper'],
            description: 'for start: a shell command, or a helper agent sent to find something out',
          },
          what: string(
            'for start: what it is for, in a few words, as the person will see it: "Run the web tests"',
          ),
          command: string('for start with kind command: the shell line to run'),
          cwd: string(
            'for start with kind command: the folder to run it in; their home folder unless said',
          ),
          minutes: {
            type: 'number',
            description:
              'for start with kind command: stop it after this many minutes, under the setting',
          },
          prompt: string('for start with kind helper: what it is to find out, in full'),
          job: string('for stop: the job id it answered, like j-3f2a91'),
          all: { type: 'boolean', description: 'for list: the recently ended ones too' },
        },
        required: ['act'],
        additionalProperties: false,
      },
      run: async (p) => {
        const act = String(p.act ?? '')
        if (act === 'stop') return rpc('jobs/stop', { job: String(p.job ?? '') })
        if (act === 'list') return rpc('jobs/list', { all: p.all === true })
        if (act !== 'start') throw new Error(`act is one of ${BACKGROUND_ACTS.join(', ')}`)
        const params: Record<string, unknown> = {}
        for (const key of ['kind', 'what', 'command', 'cwd', 'prompt']) {
          if (typeof p[key] === 'string' && p[key] !== '') params[key] = p[key]
        }
        if (typeof p.minutes === 'number') params.minutes = p.minutes
        return rpc('jobs/start', params)
      },
    },
  ]
}
