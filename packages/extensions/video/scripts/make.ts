import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tadeHome } from '@tade/core'
import { ExtensionHost, type ExtensionWorkbench } from '@tade/extensions-core'
import { videoExtension } from '../src/index.ts'
import { machineProblem } from '../src/machine.ts'

// One of the sample films, made with no window: `make.ts <sample> <folder>`. It
// goes through the very tools an agent calls, with the job they leave running
// run here instead, so what this makes is what an agent's would be.

const SAMPLES = fileURLToPath(new URL('../samples/', import.meta.url))
const say = (line: string): void => void process.stdout.write(`${line}\n`)

async function main(name: string | undefined, into: string | undefined): Promise<void> {
  const samples = (await readdir(SAMPLES)).map((one) => one.replace(/\.scenes$/, ''))
  if (!name || !into || !samples.includes(name))
    throw new Error(`make.ts <${samples.join('|')}> <folder>`)
  const out = resolve(into)
  const folder = join(out, `${name}.scenes`)
  await mkdir(out, { recursive: true })
  if (!existsSync(folder)) await cp(join(SAMPLES, `${name}.scenes`), folder, { recursive: true })

  const home = tadeHome()
  const env = process.env
  const problem = machineProblem({ home, env, settings: {} })
  if (problem !== null) throw new Error(`${name} is not made here: ${problem}`)
  const host = await ExtensionHost.load({
    builtin: [videoExtension],
    config: { extensions: {}, projects: { samples: { root: out } } },
    home,
    env,
    // A render is waited for inside its call here, which a window leaves running.
    timeoutMs: 60 * 60_000,
  })
  // What a window leaves running is run here, and waited for.
  const tade = {
    startJob: async (_task: string, job: { command: string; cwd: string }) => {
      const code = await new Promise<number | null>((done, failed) => {
        const child = spawn(job.command, { cwd: job.cwd, shell: true, stdio: 'inherit' })
        child.on('error', failed)
        child.on('close', done)
      })
      if (code !== 0) throw new Error(`it ended with ${code}`)
      return { id: name }
    },
  } as unknown as ExtensionWorkbench
  const call = async (tool: string, input: Record<string, unknown> = {}): Promise<void> => {
    const caller = { kind: 'agent', task: `samples/${name}`, project: 'samples', cwd: out } as const
    const { text } = await host.call(tool, { film: folder, ...input }, { caller, tade })
    // What a job printed was seen as it came, and its words to an agent are not for here.
    if (tool !== 'video_voice' && tool !== 'video_render') say(text)
  }

  const film = JSON.parse(await readFile(join(folder, 'film.json'), 'utf8')) as {
    title: string
    kind: string
  }
  await call('video_start', { title: film.title, kind: film.kind })
  const recorded = join(folder, 'record.json')
  if (existsSync(recorded)) {
    const asked = JSON.parse(await readFile(recorded, 'utf8')) as { name: string; url: string }
    if (!existsSync(join(folder, 'captures', `${asked.name}.json`)))
      await call('video_record', { ...asked, url: join(folder, asked.url) })
  }
  await call('video_voice')
  await call('video_look')
  await call('video_render')
}

await main(process.argv[2], process.argv[3]).catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
})
