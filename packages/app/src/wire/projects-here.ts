import {
  bareModel,
  type Config,
  canRunOnSaid,
  companyOf,
  groupTitle,
  linkOffers,
  linksByWork,
  linkWouldSay,
} from '@tade/core'
import type { ProjectCard, ProjectsAnswer, ProjectsCall, WebProjects } from '@tade/web'
import type { LinkChange } from '@tade/workbench/linking'
import { type Wiring, why } from './context.ts'

// Settings › Projects for this machine, as this window answers it (`@tade/web`'s
// `projects.ts`): each project's card from the config and the separation rules
// (`project-cards.ts`), and linking or unlinking an account through the
// workbench's own two steps (`linkingSays`, then `link` with what was read).
//
// **Written down as the device's**: a `web_did` line for every press, its verb
// and how it went, never a model or an account typed.

/** What the window gives it. */
export interface ProjectsHereDeps {
  /** The config the window holds made the one the workbench wrote. */
  use: () => void
}

export class ProjectsHere implements WebProjects {
  private readonly wire: Wiring
  private readonly deps: ProjectsHereDeps

  constructor(wire: Wiring, deps: ProjectsHereDeps) {
    this.wire = wire
    this.deps = deps
  }

  async carry(call: ProjectsCall, device: string): Promise<ProjectsAnswer> {
    let said: string | null = null
    let trouble = false
    let seen: string | undefined
    if (call.do !== 'look') {
      try {
        const got = await this.press(call)
        said = got.said
        seen = got.seen
        if (call.do !== 'says') this.record(device, `project ${call.do}`, 'done')
      } catch (err) {
        said = why(err)
        trouble = true
        if (call.do !== 'says') this.record(device, `project ${call.do}`, 'failed')
      }
    }
    const lists = (account: string) => {
      const list = this.wire.opts.client.modelsOf(account)
      return list === null || list.readAt === null
        ? []
        : list.models.map((one) => ({ id: bareModel(one.id), name: one.name }))
    }
    return {
      projects: cardsOf(this.config(), lists),
      said,
      trouble,
      ...(seen === undefined ? {} : { seen }),
    }
  }

  private config(): Config {
    return this.wire.opts.client.config ?? this.wire.opts.config
  }

  private async press(
    call: Exclude<ProjectsCall, { do: 'look' }>,
  ): Promise<{ said: string; seen?: string }> {
    const client = this.wire.opts.client
    if (call.do === 'unlink') {
      const change: LinkChange = {
        do: 'unlink',
        project: call.project,
        account: call.account,
        ...(call.model ? { model: call.model } : {}),
      }
      // What it would do is read and done at once: taking a link away only narrows.
      const seen = await client.linkingSays(change)
      const done = await client.link(change, seen)
      this.deps.use()
      return { said: done }
    }
    const change: LinkChange = {
      do: 'link',
      project: call.project,
      account: call.account,
      ...(call.model ? { model: call.model } : {}),
      ...(call.for && call.for.length > 0 ? { for: call.for } : {}),
    }
    if (call.do === 'says') {
      // The workbench's own words, then what it changes for every other project (`mayRunOn`).
      const means = await client.linkingSays(change)
      const effect = linkWouldSay(this.config(), call.project, call.account)
      return { said: effect === '' ? means : `${effect}\n${means}`, seen: means }
    }
    // Only while what was read is still what it would do (`linkNow`).
    const done = await client.link(change, call.seen)
    this.deps.use()
    return { said: done }
  }

  /** Written down as the device's: that it pressed, and how it went. */
  private record(device: string, verb: string, state: string): void {
    void this.wire.opts.client.log
      .append({ type: 'web_did', detail: { device, verb, state } })
      .catch((err: unknown) => this.wire.note(new Error(`A project press from away: ${why(err)}`)))
  }
}

/** Every project as its card draws it, with what may be linked and the models each account has. */
export function cardsOf(
  config: Config,
  modelsOf: (account: string) => { id: string; name: string }[] = () => [],
): ProjectCard[] {
  return Object.keys(config.projects).map((name) => {
    const company = companyOf(config, name)
    return {
      name,
      runsOn: canRunOnSaid(config, name),
      company: company === null ? null : groupTitle(config, company),
      work: linksByWork(config, name),
      offers: linkOffers(config, name).map((one) => ({ ...one, models: modelsOf(one.account) })),
    }
  })
}
