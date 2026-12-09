// One box with a way out, made and asked to reach it: run by hardened.test.ts
// under the hardening tade.service has. Prints what happened as one JSON line.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GvisorProvider } from '../../src/index.ts'

const root = mkdtempSync(join(tmpdir(), 'tade-gv-hard-'))
mkdirSync(join(root, 'way'))
const socket = join(root, 'way', 'egress.sock')
const server = createServer((c) => c.end('egress heard you\n'))
await new Promise<void>((resolve) => server.listen(socket, resolve))
const out: Record<string, unknown> = {}
try {
  const box = await new GvisorProvider({ root: join(root, 'boxes') }).create({
    id: `hard-${process.pid}`,
    task: 'suite/hardened',
    env: {},
    egress: { socket },
  })
  const asked = await box.exec(
    [
      'node',
      '-e',
      `require('node:net').connect(process.argv[1]).on('data',(d)=>process.stdout.write(d))`,
      box.info.egress as string,
    ],
    { timeoutMs: 20_000 },
  )
  out.heard = asked.stdout
  await box.destroy()
} catch (cause) {
  out.failed = (cause as Error).message
}
server.close()
rmSync(root, { recursive: true, force: true })
console.log(JSON.stringify(out))
