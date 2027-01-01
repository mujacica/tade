import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path'
import {
  type Check,
  holds,
  interpolate,
  type Preparation,
  readEnvFile,
  readPathFile,
  runnerArch,
  runnerOs,
  type StepContext,
} from '@tade/checks-core'
import { envNamed, inJob, scriptShell, slashed } from '@tade/core'
import { stop } from './stop.ts'

// Running what CI does before a check, and handing on what it leaves.
//
// The reading (`ci.ts`) puts on a check the steps before it in its job that
// leave something for it (`Check.prepare`); this runs them the way the runner
// would — in order, each once a run, in a shell with `$GITHUB_ENV`,
// `$GITHUB_PATH` and `$GITHUB_OUTPUT` to write to — and gives every later one,
// and the check, what they wrote. A folder `actions/cache` keeps is kept
// under Tade's home by its key, restored where it was kept and kept once the
// step that fills it on a miss has run.
//
// What it cannot do here it does not do, and says so in the check's log: a
// step that needs a secret, an action that is not the cache, a condition or a
// key that asks what only CI knows. A step that was not done is not a step
// that failed; a step that failed stops the check, which is red for it and
// says which.

/** Where its own files go under `keep`: kept folders, and a temp folder a run. */
const KEPT = 'kept'
const TEMP = 'temp'

/** How long a stopped step is given to end politely before it is killed. */
const GRACE_MS = 2_000

/** What a check is handed by what ran before it, or the step that failed. */
export interface Prepared {
  env: Record<string, string>
  failed: string | null
}

/** Each step's outcome and what it answered, by id, as later steps ask (`steps.<id>`). */
type Steps = Record<string, { outputs: Record<string, string>; outcome: string }>

/** What the steps of one job have left so far in one run. */
interface Job {
  env: Record<string, string>
  paths: string[]
  steps: Steps
  done: Map<string, 'ok' | 'skipped' | 'failed'>
  failed: string | null
  /** Kept folders to keep once what fills them has run: each folder, then the store marked whole. */
  saves: { store: string; folders: { from: string; to: string }[] }[]
}

export interface Preparer {
  /** Run what this check needs done first, saying each step to `say`. */
  before(check: Check, say: (text: string) => void, signal: AbortSignal): Promise<Prepared>
  /** Take away what the run made for itself. */
  close(): Promise<void>
}

export function makePreparer(opts: {
  root: string
  /** Tade's home's folder for this, never the project. */
  keep: string
  env: Readonly<Record<string, string | undefined>>
}): Preparer {
  const jobs = new Map<string, Job>()
  const temp = join(opts.keep, TEMP, `${process.pid}-${randomBytes(4).toString('hex')}`)
  let made = false

  const jobOf = (check: Check): Job => {
    const name = check.from ?? ''
    let job = jobs.get(name)
    if (!job) {
      job = { env: {}, paths: [], steps: {}, done: new Map(), failed: null, saves: [] }
      jobs.set(name, job)
    }
    return job
  }

  const contextOf = (job: Job, step: Preparation, env: Record<string, string>): StepContext => ({
    os: runnerOs(process.platform),
    arch: runnerArch(process.arch),
    temp,
    event: step.event ?? null,
    workspace: opts.root,
    steps: job.steps,
    env,
    hashFiles: (patterns) => hashFiles(opts.root, patterns),
  })

  const handed = (job: Job): Record<string, string> => {
    const path = [...job.paths, envNamed(opts.env, 'PATH') ?? ''].filter(Boolean).join(delimiter)
    return { ...job.env, ...(job.paths.length > 0 ? { PATH: path } : {}) }
  }

  // One at a time: two checks of one job both waiting on its first step must
  // not both run it.
  let turn: Promise<unknown> = Promise.resolve()

  return {
    before(check, say, signal) {
      const next = turn.then(() => prepare(check, say, signal))
      // The caller hears the failure through `next`; the next in line only
      // waits for this one to be over, whichever way it ended.
      turn = Promise.allSettled([next])
      return next
    },
    async close() {
      await turn
      if (made) await rm(temp, { recursive: true, force: true })
    },
  }

  async function prepare(
    check: Check,
    say: (text: string) => void,
    signal: AbortSignal,
  ): Promise<Prepared> {
    const job = jobOf(check)
    const steps = check.prepare ?? []
    if (steps.length === 0) return { env: {}, failed: null }
    if (!made) {
      await mkdir(temp, { recursive: true })
      made = true
    }
    for (const step of steps) {
      if (job.failed) break
      const earlier = job.done.get(step.key)
      if (earlier) {
        say(
          `[before: ${step.name} — ${earlier === 'ok' ? 'done' : 'not done'} earlier in this run]\n`,
        )
        continue
      }
      const outcome = await doStep(job, step, say, signal)
      job.done.set(step.key, outcome)
      if (step.id)
        job.steps[step.id] ??= {
          outputs: {},
          outcome: outcome === 'ok' ? 'success' : outcome === 'failed' ? 'failure' : 'skipped',
        }
      if (outcome === 'failed') job.failed = step.name
    }
    if (!job.failed) {
      for (const save of job.saves.splice(0)) {
        const there = save.folders.filter((folder) => existsSync(folder.from))
        // A kept folder half there is not one: kept only when every folder is.
        if (there.length < save.folders.length) continue
        try {
          for (const folder of there) {
            say(`[before: keeping ${folder.from}]\n`)
            await copyTree(folder.from, folder.to)
          }
          await writeFile(join(save.store, 'done'), '')
        } catch (err) {
          say(`[before: could not keep it: ${String(err)}]\n`)
          await rm(save.store, { recursive: true, force: true })
        }
      }
    }
    return { env: handed(job), failed: job.failed }
  }

  async function doStep(
    job: Job,
    step: Preparation,
    say: (text: string) => void,
    signal: AbortSignal,
  ): Promise<'ok' | 'skipped' | 'failed'> {
    const notDone = (why: string): 'skipped' => {
      say(`[before: ${step.name} — not run here: ${why}]\n`)
      return 'skipped'
    }
    const base = { ...opts.env, ...handed(job) } as Record<string, string>
    const stepEnv: Record<string, string> = {}
    for (const [name, value] of Object.entries(step.env ?? {})) {
      const answered = interpolate(value, contextOf(job, step, { ...base, ...stepEnv }))
      if (answered === null) return notDone(`its \`env: ${name}\` asks what only CI knows`)
      stepEnv[name] = answered
    }
    const ctx = contextOf(job, step, { ...base, ...stepEnv })
    if (step.only !== undefined) {
      const held = holds(step.only, ctx)
      if (held === null)
        return notDone(`it runs only when \`${step.only}\`, which only CI can answer`)
      if (!held) {
        say(`[before: ${step.name} — not run: \`${step.only}\` does not hold]\n`)
        return 'skipped'
      }
    }
    if (step.skip) return notDone(step.skip)
    if (step.keep) return keep(job, step, step.keep, ctx, say, notDone)
    if (!step.run) return notDone('it has nothing to run')
    const run = interpolate(step.run, ctx)
    if (run === null) return notDone('its command asks what only CI knows')
    say(`[before: ${step.name}]\n`)
    const files = join(temp, `step-${randomBytes(4).toString('hex')}`)
    await mkdir(files, { recursive: true })
    const script = join(files, 'run.sh')
    const envFile = join(files, 'env')
    const pathFile = join(files, 'path')
    const outputFile = join(files, 'output')
    await Promise.all([
      writeFile(script, run),
      writeFile(envFile, ''),
      writeFile(pathFile, ''),
      writeFile(outputFile, ''),
    ])
    const shell =
      step.shell === 'sh' ? ['sh', '-e'] : ['bash', '--noprofile', '--norc', '-eo', 'pipefail']
    // A bare `bash` on Windows is the one that starts Linux.
    const program = process.platform === 'win32' ? scriptShell() : (shell[0] as string)
    const code = await runOne(program, [...shell.slice(1), slashed(script)], {
      cwd: step.cwd ? join(opts.root, step.cwd) : opts.root,
      env: {
        ...base,
        ...stepEnv,
        GITHUB_ENV: envFile,
        GITHUB_PATH: pathFile,
        GITHUB_OUTPUT: outputFile,
        GITHUB_WORKSPACE: opts.root,
        RUNNER_TEMP: temp,
        RUNNER_OS: ctx.os,
        RUNNER_ARCH: ctx.arch,
      },
      ms: Math.max(1, Math.round(step.minutes * 60_000)),
      signal,
      say,
    })
    if (code !== 0) {
      say(`[before: ${step.name} — ${code === null ? 'stopped' : `exited ${code}`}]\n`)
      await rm(files, { recursive: true, force: true })
      return 'failed'
    }
    // Written before the step ran, so a file that is gone is a step that took
    // it away, and its answer is that it wrote nothing.
    const [env, path, output] = await Promise.all(
      [envFile, pathFile, outputFile].map((file) => readFile(file, 'utf8').catch(missingIsEmpty)),
    )
    await rm(files, { recursive: true, force: true })
    Object.assign(job.env, readEnvFile(env ?? ''))
    // Each added folder goes ahead of every one before it, as on the runner.
    job.paths = [...readPathFile(path ?? '').reverse(), ...job.paths]
    if (step.id) job.steps[step.id] = { outputs: readEnvFile(output ?? ''), outcome: 'success' }
    return 'ok'
  }

  async function keep(
    job: Job,
    step: Preparation,
    what: { paths: string; key: string },
    ctx: StepContext,
    say: (text: string) => void,
    notDone: (why: string) => 'skipped',
  ): Promise<'ok' | 'skipped'> {
    const key = interpolate(what.key, ctx)
    const paths = interpolate(what.paths, ctx)
    if (key === null || paths === null || key.trim() === '') {
      return notDone('its key or its folder asks what only CI knows')
    }
    const targets = paths
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => resolve(opts.root, line.replace(/^~(?=\/|$)/, homedir())))
    // Only where a run here may write: the checkout and the run's own temp
    // folder. A kept folder anywhere else is somebody's, not this run's.
    const outside = targets.find((target) => !within(opts.root, target) && !within(temp, target))
    if (outside)
      return notDone(`it keeps ${outside}, outside the checkout and the runner's temp folder`)
    const store = join(opts.keep, KEPT, createHash('sha256').update(key).digest('hex').slice(0, 32))
    const kept = await stat(join(store, 'done')).then(
      () => true,
      (err: unknown) => {
        if (isMissing(err)) return false
        throw err
      },
    )
    if (kept) {
      say(`[before: ${step.name} — restoring what was kept under ${key}]\n`)
      for (const [i, target] of targets.entries()) {
        const from = join(store, String(i))
        if (existsSync(from)) await copyTree(from, target)
      }
    } else {
      say(`[before: ${step.name} — nothing kept under ${key} yet]\n`)
      await rm(store, { recursive: true, force: true })
      job.saves.push({
        store,
        folders: targets.map((target, i) => ({ from: target, to: join(store, String(i)) })),
      })
    }
    if (step.id)
      job.steps[step.id] = { outputs: { 'cache-hit': kept ? 'true' : 'false' }, outcome: 'success' }
    return 'ok'
  }
}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

function missingIsEmpty(err: unknown): string {
  if (isMissing(err)) return ''
  throw err
}

/** Whether `path` is `dir` or under it. */
function within(dir: string, path: string): boolean {
  const rel = relative(dir, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** `hashFiles` over plain paths; null where a pattern is a glob, which is not answered here. */
function hashFiles(root: string, patterns: readonly string[]): string | null {
  const hash = createHash('sha256')
  let any = false
  for (const pattern of patterns) {
    if (/[*?[\]{}!]/.test(pattern)) return null
    const file = resolve(root, pattern)
    try {
      if (!statSync(file).isFile()) continue
      hash.update(createHash('sha256').update(readFileSync(file)).digest())
      any = true
    } catch (err) {
      // Not there: what the runner's hashFiles answers is '' for nothing found.
      // Anything else is a look that failed, and the expression cannot be told.
      if (!isMissing(err)) return null
    }
  }
  return any ? hash.digest('hex') : ''
}

/** A folder copied whole, cloned where the disk can (APFS, a reflink). */
async function copyTree(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true })
  const args =
    process.platform === 'darwin'
      ? ['-cR', `${from}/.`, to]
      : ['-a', '--reflink=auto', `${from}/.`, to]
  const code = await runOne('cp', args, { cwd: '/', env: process.env, ms: 30 * 60_000 })
  if (code !== 0 && process.platform === 'darwin') {
    // `-c` needs APFS on both sides: a plain copy where it is not.
    const plain = await runOne('cp', ['-R', `${from}/.`, to], {
      cwd: '/',
      env: process.env,
      ms: 30 * 60_000,
    })
    if (plain !== 0) throw new Error(`cp exited ${plain}`)
  } else if (code !== 0) throw new Error(`cp exited ${code}`)
}

/** One process, detached in its own group, ended at its limit or when the signal goes. */
function runOne(
  command: string,
  args: readonly string[],
  opts: {
    cwd: string
    env: NodeJS.ProcessEnv
    ms: number
    signal?: AbortSignal
    say?: (text: string) => void
  },
): Promise<number | null> {
  return new Promise((done) => {
    const held = inJob(command, args, { env: opts.env })
    const child = spawn(held.file, held.args, {
      cwd: opts.cwd,
      env: opts.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => opts.say?.(chunk))
    child.stderr?.on('data', (chunk: string) => opts.say?.(chunk))
    let stopped = false
    const end = () => {
      stopped = true
      stop(child.pid ?? null, 'SIGTERM')
      const kill = setTimeout(() => stop(child.pid ?? null, 'SIGKILL'), GRACE_MS)
      kill.unref?.()
    }
    const timer = setTimeout(end, opts.ms)
    timer.unref?.()
    opts.signal?.addEventListener('abort', end, { once: true })
    if (opts.signal?.aborted) end()
    const finish = (code: number | null) => {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', end)
      done(stopped ? null : code)
    }
    child.once('error', () => finish(127))
    child.once('close', (code) => finish(code ?? 1))
  })
}
