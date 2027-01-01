import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { WORKER_ENV } from '@tade/harnesses-core'
import {
  BANNER_SAYS,
  bannerSettled,
  doing,
  drawn,
  emptyScreen,
  replayed,
  signalled,
  withBanner,
  withStatus,
} from './draw.ts'
import { HostToLane, hostPaths, wireLine } from './host-wire.ts'
import { picturesFolder } from './lane-pictures.ts'
import { reachHost, tellHost } from './lane-view.ts'
import { readLaunch } from './launch.ts'
import { followLooks } from './look-lines.ts'
import type { Drawn, RecordLine, Said } from './said.ts'
import { LaneTerminal } from './terminal.ts'
import { listed, namedTools } from './tools.ts'

// What runs in a durable agent's lane when its agent is the agent host's (`host.ts`): a view.
//
//   node view.ts <launch.json> [opening instruction]
//
// It reaches its home's host — starting it where none runs — and says which agent it is for, with
// the lane's own folder and environment, which are the agent's (`open`). Then it draws what the
// host sends with the lane drawing (`draw.ts`), and sends what a person types. The agent is not this
// process: when this lane ends — the window closed under `pty`, the terminal shut — the agent
// works on, and the next lane on it shows where it is. It ends when the host says the agent ended:
// Tade stopped it, or it could not start.
//
// A host that goes away mid-view is dialled again, and started again where none answers: the
// agent comes back from its store, the commands it was running come back from their keepers.

const [launchPath, opening = ''] = process.argv.slice(2)
if (!launchPath) {
  process.stderr.write('usage: view.ts <launch.json> [opening instruction]\n')
  process.exit(2)
}

let launch: ReturnType<typeof readLaunch>
try {
  launch = readLaunch(launchPath)
} catch (err) {
  process.stderr.write(`Tade could not start this agent: ${(err as Error).message}\n`)
  process.exit(1)
}

const paths = hostPaths(dirname(launch.store))
/** What each tool its lender names is called, for the calls drawn here (`namedTools`). */
const NAMED = namedTools(listed(process.env[WORKER_ENV.tools]))
const term = new LaneTerminal(emptyScreen(process.cwd(), NAMED))
const banner = {
  harness: BANNER_SAYS,
  task: process.env[WORKER_ENV.task] || null,
  where: process.cwd().replace(homedir(), '~'),
}
term.screen = withBanner(term.screen, banner)
term.set(term.screen)

const show = (event: Drawn) => term.set(drawn(term.screen, event, Date.now()))

/** The lane's environment, as strings: what the agent's commands and its account run under. */
function ownEnv(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) out[key] = value
  return out
}

let socket: Awaited<ReturnType<typeof reachHost>> = null
let ended = false
/** The opening is told every time the lane reaches a host: the host says it once (`openingId`). */
const told = opening

function heard(message: HostToLane): void {
  switch (message.type) {
    case 'replay':
      // The past, as the record has it, under the banner: everything drawn so far is replaced.
      // What it was sent comes back on ↑ and ctrl+r; the history keeps a line once in a row.
      term.remember(
        (message.lines as unknown as RecordLine[]).flatMap((line) =>
          line.type === 'sent' ? [line.text] : [],
        ),
      )
      term.screen = withBanner(
        replayed(emptyScreen(process.cwd(), NAMED), message.lines as unknown as RecordLine[]),
        banner,
      )
      term.reprint()
      return
    case 'said':
      term.set(signalled(term.screen, message.said as unknown as Said, Date.now()))
      return
    case 'drawn':
      show({ kind: message.kind, text: message.text } as Drawn)
      if (message.kind === 'you') term.remember([message.text])
      return
    case 'status':
      term.set(withStatus(term.screen, message.status as never))
      return
    case 'doing':
      term.set(doing(term.screen, message.doing as never))
      return
    case 'settled':
      term.set(bannerSettled(term.screen))
      return
    case 'framed':
      term.framed(message.framed)
      return
    case 'ended':
      if (message.why) show({ kind: 'problem', text: message.why })
      // Kept on screen a moment for whoever looks when it could not start.
      setTimeout(() => void end(message.code), message.code === 0 ? 0 : 2_000)
      return
  }
}

async function connected(): Promise<void> {
  socket = await reachHost(paths)
  if (ended) return
  if (!socket) {
    show({
      kind: 'problem',
      text: `could not reach the agent host (its log: ${paths.log.replace(homedir(), '~')}); trying again`,
    })
    setTimeout(() => void connected(), 5_000).unref()
    return
  }
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    buffer += chunk
    let at = buffer.indexOf('\n')
    while (at >= 0) {
      const message = wireLine(HostToLane, buffer.slice(0, at))
      buffer = buffer.slice(at + 1)
      at = buffer.indexOf('\n')
      if (message) heard(message)
    }
  })
  const lost = () => {
    if (ended || !socket) return
    socket = null
    show({ kind: 'note', text: 'the agent host went away; reaching it again' })
    setTimeout(() => void connected(), 500).unref()
  }
  socket.on('close', lost)
  socket.on('error', lost)
  tellHost(socket, {
    type: 'open',
    launch: launchPath as string,
    cwd: process.cwd(),
    env: ownEnv(),
    opening: told,
  })
}

async function end(code: number): Promise<void> {
  if (ended) return
  ended = true
  socket?.destroy()
  term.close()
  process.exit(code)
}

// A view ending is only a view ending: the agent works on in the host.
for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const) process.on(signal, () => void end(0))

term.listen({
  pictures: picturesFolder(launchPath),
  send(text) {
    if (socket) tellHost(socket, { type: 'typed', text })
    else show({ kind: 'problem', text: 'not sent: the agent host is not reachable yet' })
  },
  now(text) {
    if (socket) tellHost(socket, { type: 'typed', text, now: true })
    else show({ kind: 'problem', text: 'not sent: the agent host is not reachable yet' })
  },
  hurry() {
    if (socket) tellHost(socket, { type: 'hurry' })
    else show({ kind: 'problem', text: 'not sent: the agent host is not reachable yet' })
  },
  stop() {
    if (socket) tellHost(socket, { type: 'stop' })
  },
})

// A gate's looks at this agent's work, drawn where each began.
if (launch.looks) {
  const folder = dirname(launch.looks).replace(homedir(), '~')
  followLooks(
    launch.looks,
    (looks) => term.looked(looks, folder),
    (why) => show({ kind: 'problem', text: `a check of this work cannot be shown: ${why}` }),
  )
}

void connected()
