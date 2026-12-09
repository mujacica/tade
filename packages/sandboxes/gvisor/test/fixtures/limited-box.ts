// One box with a 300 MiB ceiling, asked to hold 2 GiB. Prints what happened as
// one JSON line for limits.test.ts to read. With `leave`, the box is made and
// left running, as a node that stops leaves its boxes, and the root kept.
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { GvisorProvider } from '../../src/index.ts'

const root = process.argv[2] as string
const leave = process.argv[3] === 'leave'
const provider = new GvisorProvider({
  root,
  limits: { memoryBytes: 300 * 1024 ** 2, cpus: 1, pids: 512 },
})
const out: Record<string, unknown> = {
  limits: provider.capabilities.limits,
  why: provider.capabilities.why.limits ?? null,
}
if (provider.capabilities.limits) {
  const box = await provider.create({
    id: `limited-${process.pid}`,
    task: 'suite/limits',
    env: {},
    egress: null,
  })
  if (leave) {
    console.log(JSON.stringify({ left: box.info.id }))
    process.exit(0)
  }
  const saved = JSON.parse(readFileSync(join(root, 'boxes', box.info.id, 'box.json'), 'utf8'))
  out.cgroup = saved.cgroup
  out.memoryMax = readFileSync(join(saved.cgroup, 'memory.max'), 'utf8').trim()
  out.cpuMax = readFileSync(join(saved.cgroup, 'cpu.max'), 'utf8').trim()
  out.inCgroup = readFileSync(join(saved.cgroup, 'cgroup.procs'), 'utf8').trim().split('\n').length
  const ran = await box.exec(
    [
      'node',
      '-e',
      'const a=[];for(let i=0;i<2048;i++)a.push(Buffer.alloc(1<<20,1));console.log("held 2 GiB")',
    ],
    { timeoutMs: 60_000 },
  )
  out.held = ran.stdout.includes('held 2 GiB')
  out.events = readFileSync(join(saved.cgroup, 'memory.events'), 'utf8')
  await box.destroy()
}
rmSync(root, { recursive: true, force: true })
console.log(JSON.stringify(out))
