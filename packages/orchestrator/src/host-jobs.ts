// The `ToolHost` methods behind `tade_background` (`tools-jobs.ts`). Their own
// file because `tool-host.ts` is at its budget.
//
// **The jobs are the window's** (`app/src/wire/jobs.ts`): it holds the runner,
// hears the journal that ends a helper, tells the orchestrator when one ends,
// and ends every one when it closes. With no window, nothing could tell the
// orchestrator a job ended, so nothing is started.

type Handler = (params: Record<string, unknown>) => Promise<unknown>

/** What `tade_background start` asks, as the window takes it. */
export interface JobStartAsk {
  kind: 'command' | 'helper'
  what: string
  command?: string
  cwd?: string
  minutes?: number
  prompt?: string
}

/** What the window answers for them. */
export interface JobsHost {
  start(ask: JobStartAsk): Promise<string>
  stop(job: string): Promise<string>
  list(all: boolean): Promise<string>
}

const NO_WINDOW =
  'background jobs are the window’s, and no window is open to tell you when one ends: run it in the foreground'

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export function jobMethods(host: () => JobsHost | undefined): Record<string, Handler> {
  const found = () => {
    const one = host()
    if (!one) throw new Error(NO_WINDOW)
    return one
  }
  return {
    'jobs/start': async (p) => {
      const kind = p.kind === 'helper' ? 'helper' : 'command'
      const ask: JobStartAsk = { kind, what: text(p.what) }
      if (text(p.command)) ask.command = text(p.command)
      if (text(p.cwd)) ask.cwd = text(p.cwd)
      if (text(p.prompt)) ask.prompt = text(p.prompt)
      const minutes = Number(p.minutes)
      if (Number.isFinite(minutes) && minutes > 0) ask.minutes = Math.ceil(minutes)
      return found().start(ask)
    },
    'jobs/stop': async (p) => found().stop(text(p.job)),
    'jobs/list': async (p) => found().list(p.all === true),
  }
}
