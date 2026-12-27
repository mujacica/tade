// The `ToolHost` method behind `tade_thread` (`tools-threads.ts`). Its own file
// because `tool-host.ts` is at its budget.
//
// **It is the window's**: the threads are folded there and their lines go
// through the Threads place's own door (`app/src/wire/thread-talk.ts`), which
// is also where making or renaming a channel is checked against what the
// person said — never here, where the model's call lands.

type Handler = (params: Record<string, unknown>) => Promise<string>

/** What `tade_thread` asks, as the window takes it. */
export interface ThreadAsk {
  act: string
  thread?: string
  place?: string
  title?: string
  name?: string
  text?: string
  task?: string
  into?: string
  said?: string
}

/** What the window answers for it. Without a window, there are no threads to act on. */
export interface ThreadsHost {
  act(req: ThreadAsk): Promise<string>
}

const FIELDS = ['thread', 'place', 'title', 'name', 'text', 'task', 'into', 'said'] as const

export function threadMethods(host: () => ThreadsHost | undefined): Record<string, Handler> {
  return {
    'threads/act': async (p) => {
      const found = host()
      if (!found) throw new Error('the threads are the window’s, and no window is open')
      const req: ThreadAsk = { act: String(p.act ?? '') }
      for (const key of FIELDS) if (typeof p[key] === 'string') req[key] = p[key] as string
      return found.act(req)
    },
  }
}
