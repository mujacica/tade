import { appendFileSync } from 'node:fs'
import { FALLBACK_ROOTS, projector, Tickets, webServer } from '@tade/web'
import { input, NOW } from '../../../web/test/fixtures.ts'
import { finishWindow } from '../../src/quitting.ts'

// The away view a reload of Tade takes down and brings back, run by
// `reload-serving.test.ts`: a listener on the port it is handed, over the
// page's files in the folder it is handed, written up with its pid, its epoch
// and the shell version it serves. A line on stdin is the reload: the listener
// closes as the window's does, and `finishWindow` starts this process again
// the way `tade app` does (`startAgain`, `execve`). What comes back listens on
// the same port and reads the folder again.
//
//   node reload-serving.ts <log> <port> <assets> <home>

const [log = '', port = '0', assets = '', home = ''] = process.argv.slice(2)
const GENERATION = 'TADE_TEST_GENERATION'
const generation = Number(process.env[GENERATION] ?? '1')
const say = (line: string) => appendFileSync(log, `${generation} ${line}\n`)

// The projection is stamped with the listener's own epoch, as the window's is:
// it is what a page reads a new Tade off.
let epoch = ''
const server = webServer({
  home,
  assets,
  surface: {
    enabled: true,
    bind: 'loopback',
    port: Number(port),
    trustedHosts: [],
    publicName: null,
    passkeyMs: 0,
    acting: false,
    talking: false,
    installing: true,
    keepsView: false,
    pushing: false,
    pushDetails: false,
  },
  roots: FALLBACK_ROOTS,
  readingFor: () => {
    const first = input()
    return projector({ ...first, lifetime: { ...first.lifetime, epoch } }, NOW)
  },
  tickets: new Tickets(),
  confirm: async () => ({ let: false, why: 'refused' }),
})
epoch = server.epoch
await server.listen()
say(`up ${process.pid} ${server.epoch}`)

process.stdin.once('data', () => {
  void (async () => {
    process.stdin.pause()
    process.env[GENERATION] = String(generation + 1)
    await finishWindow(
      {
        together: [{ name: 'the away view', close: () => server.close() }],
        last: { name: 'the workbench', close: async () => {} },
        meanwhile: [],
      },
      { reload: true, say },
    )
  })()
})
