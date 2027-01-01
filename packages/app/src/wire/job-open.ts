import { homedir } from 'node:os'
import { jobEndSaid, jobThread } from '@tade/core'
import { homeShortened, JOB_PART, type JobOpenedIn, type JobRead, jobOut } from '@tade/web'
import type { Jobs, OpenedJob } from '@tade/workbench/jobs'
import type { HeldPart, JobOpenView } from '../panels/background/open.ts'
import { type Wiring, why } from './context.ts'

// The background job opened in the window's modal: read when it is opened, and
// again a second at a time for as long as it is in front and running. Nothing is
// read for a job nobody opened, and nothing once it is closed. What a page reads
// of the same one is cleaned by the same rule (`@tade/web`'s `jobOut`).

const AGAIN_MS = 1_000

/** How much of what it printed is held at once; what was let go is a press away (`earlier`). */
const HELD_MOST = 8 * JOB_PART

/** A job as it was read, in the shape its cleaning takes (`jobOut`). */
export function jobOpenedIn(read: OpenedJob): JobOpenedIn {
  const { job } = read
  return {
    job: { ...job, what: job.what || job.command || job.agent || job.id },
    ended:
      job.ended === null
        ? null
        : { at: job.ended.at, how: job.ended.how, said: jobEndSaid(job.ended) },
    thread: jobThread(job),
    command: read.command,
    out: read.out,
  }
}

export class JobOpen {
  private readonly wire: Wiring
  private readonly jobs: () => Jobs
  private readonly known: () => readonly string[]
  private view: JobOpenView | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  /** What the last read came to, so one that found nothing new is not cleaned again. */
  private last = ''

  constructor(wire: Wiring, jobs: () => Jobs, known: () => readonly string[]) {
    this.wire = wire
    this.jobs = jobs
    this.known = known
  }

  /** The one in front, as far as it has been read. */
  shown(): JobOpenView | null {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'background' || panel.open === null) return null
    return this.view?.id === panel.open ? this.view : null
  }

  async open(id: string): Promise<void> {
    this.close()
    this.view = { id, job: null, parts: [], open: '', problem: null }
    await this.read(id)
  }

  /** What it printed before what is held, put in front of it. */
  async earlier(id: string): Promise<void> {
    const view = this.view
    const first = view?.parts[0]
    if (view?.id !== id || !first || first.from === 0) return
    try {
      const said = await this.part(id, { before: first.from })
      if (this.view?.id !== id || said?.out?.says !== 'words') return
      const part = { from: said.out.from, next: said.out.next, text: said.out.text }
      this.view = { ...this.view, parts: [part, ...this.view.parts] }
    } catch (err) {
      if (this.view?.id === id) this.view = { ...this.view, problem: why(err) }
      this.wire.note(err)
    }
    this.wire.draw()
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.view = null
    this.last = ''
  }

  private async part(id: string, ask: { from?: number; before?: number }): Promise<JobRead | null> {
    const read = await this.jobs().opened(id, ask, JOB_PART)
    return read ? this.cleaned(read) : null
  }

  private cleaned(read: OpenedJob): JobRead {
    const home = homedir()
    return jobOut(jobOpenedIn(read), this.known(), (text) => homeShortened(text, home))
  }

  private async read(id: string): Promise<void> {
    let again = false
    try {
      const from = this.view?.parts.at(-1)?.next
      const read = await this.jobs().opened(id, from === undefined ? {} : { from }, JOB_PART)
      if (this.view?.id !== id) return
      if (!read) this.view = { ...this.view, problem: 'This job is not listed any more.' }
      else {
        const stands = [read.out?.size, read.out?.open, read.out?.next, read.job.ended?.at].join()
        if (stands !== this.last || this.view.job === null) {
          this.last = stands
          this.took(this.cleaned(read))
          this.wire.draw()
        }
        // One ended is read on to its end; a helper's own words are in its thread.
        again = read.job.ended === null || read.out?.more === true
      }
    } catch (err) {
      if (this.view?.id !== id) return
      this.view = { ...this.view, problem: why(err) }
      this.wire.note(err)
      again = true
    }
    if (!again) return this.wire.draw()
    this.timer = setTimeout(() => {
      // Closed, or another opened since: nothing is read for one nobody looks at.
      if (this.shown()?.id === id) void this.read(id)
      else if (this.view?.id === id) this.close()
    }, AGAIN_MS)
    this.timer.unref?.()
  }

  private took(job: JobRead): void {
    const view = this.view
    if (!view) return
    const { out } = job
    if (out === null || out.says === 'gone') {
      this.view = { ...view, job, open: '', problem: null }
      return
    }
    const parts = [...view.parts]
    const last = parts.at(-1)
    const grown: HeldPart = { from: out.from, next: out.next, text: out.text }
    // Small ones are one part, so a day of lines is not a thousand of them.
    if (last && last.next === grown.from && last.text.length + grown.text.length <= JOB_PART)
      parts[parts.length - 1] = {
        from: last.from,
        next: grown.next,
        text: last.text + grown.text,
      }
    else parts.push(grown)
    // Only while the newest is followed: what somebody is reading is not taken from under them.
    const panel = this.wire.state.panel
    if (panel?.kind === 'background' && panel.following)
      while (parts.length > 1 && parts.reduce((sum, one) => sum + one.text.length, 0) > HELD_MOST)
        parts.shift()
    this.view = { ...view, job, parts, open: out.open, problem: null }
  }
}
