import {
  accountNamed,
  bareModel,
  type Config,
  canRunOnSaid,
  companyOf,
  type GroupCard,
  groupCards,
  groupOf,
  groupTitle,
  hasLinks,
  linesIn,
  linkedTo,
  linkOffers,
  linksByWork,
  linkWouldSay,
  mayRunOnNames,
  ownSignInOn,
  perCompany,
  THINKING_LEVELS,
  tadeCard,
} from '@tade/core'
import type { LinkModel, ProjectCard, ProjectsAnswer, ProjectsCall, WebProjects } from '@tade/web'
import type { LinkChange } from '@tade/workbench/linking'
import { type Wiring, why } from './context.ts'

// Settings › Projects for this machine, as this window answers it (`@tade/web`'s
// `projects.ts`): each project's card from the config and the separation rules
// (`project-cards.ts`), and linking or unlinking an account through the
// workbench's own two steps (`linkingSays`, then `link` with what was read);
// a link's model and thinking are changed the same way (`relink`).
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

  /** Every group's card as the config stands now (`groupCards`). */
  groupsNow(): GroupCard[] {
    return groupCards(this.config())
  }

  /** Every project's card as the config stands now, with the models each account last said it has. */
  cardsNow(): ProjectCard[] {
    return cardsOf(this.config(), (account) => this.modelsOf(account))
  }

  async carry(call: ProjectsCall, device: string): Promise<ProjectsAnswer> {
    let said: string | null = null
    let trouble = false
    let seen: string | undefined
    const asks = call.do === 'says' || call.do === 'says-group' || call.do === 'says-relink'
    if (call.do !== 'look') {
      try {
        const got = await this.press(call)
        said = got.said
        seen = got.seen
        if (!asks) this.record(device, `project ${call.do}`, 'done')
      } catch (err) {
        said = why(err)
        trouble = true
        if (!asks) this.record(device, `project ${call.do}`, 'failed')
      }
    }
    const config = this.config()
    return {
      projects: cardsOf(config, (account) => this.modelsOf(account)),
      groups: groupCards(config),
      tade: tadeCard(config),
      several: perCompany(config),
      accounts: [
        ...(ownSignInOn(config) ? [accountNamed(config, null)] : []),
        ...Object.keys(config.accounts),
      ],
      own: accountNamed(config, null),
      levels: THINKING_LEVELS,
      said,
      trouble,
      ...(seen === undefined ? {} : { seen }),
    }
  }

  /** The models an account last said it has, as a link names them: none where never read. */
  private modelsOf(account: string | null): LinkModel[] {
    const list = this.wire.opts.client.modelsOf(account)
    if (list === null || list.readAt === null) return []
    return [
      // A line is whichever of it is newest as work starts, so its levels are asked then.
      ...linesIn(list.models.map((one) => one.id)).map((line) => ({
        id: line,
        name: `Newest ${line[0]?.toUpperCase()}${line.slice(1)}`,
        levels: [],
      })),
      // One model by two names, as a longer window has, is one a link can name.
      ...list.models
        .map((one) => ({
          id: bareModel(one.id),
          name: one.name,
          levels: one.thinkingLevels ?? [],
        }))
        .filter((one, at, all) => all.findIndex((other) => other.id === one.id) === at),
    ]
  }

  private config(): Config {
    return this.wire.opts.client.config ?? this.wire.opts.config
  }

  private async press(
    call: Exclude<ProjectsCall, { do: 'look' }>,
  ): Promise<{ said: string; seen?: string }> {
    const client = this.wire.opts.client
    if (call.do === 'says-group') {
      const means = await client.linkingSays(call.change)
      return { said: means, seen: means }
    }
    if (call.do === 'group') {
      const done = await client.link(call.change, call.seen)
      this.deps.use()
      return { said: done }
    }
    if (call.do === 'says-relink' || call.do === 'relink') {
      const change: LinkChange = {
        do: 'relink',
        project: call.project,
        row: call.row,
        account: call.account,
        ...(call.was ? { was: call.was } : {}),
        ...(call.model ? { model: call.model } : {}),
        ...(call.thinking ? { thinking: call.thinking } : {}),
        ...(call.when ? { when: call.when } : {}),
      }
      if (call.do === 'says-relink') {
        const means = await client.linkingSays(change)
        return { said: means, seen: means }
      }
      const done = await client.link(change, call.seen)
      this.deps.use()
      return { said: done }
    }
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
      ...(call.thinking ? { thinking: call.thinking } : {}),
      ...(call.when ? { when: call.when } : {}),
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
  modelsOf: (account: string | null) => LinkModel[] = () => [],
): ProjectCard[] {
  return Object.keys(config.projects).map((name) => {
    const company = companyOf(config, name)
    const group = groupOf(config, name)
    return {
      name,
      runsOn: canRunOnSaid(config, name),
      accounts: mayRunOnNames(config, name),
      linked: hasLinks(config, name),
      group: group === null ? null : { id: group, title: groupTitle(config, group) },
      company: company === null ? null : groupTitle(config, company),
      work: linksByWork(config, name),
      offers: linkOffers(config, name).map((one) => ({ ...one, models: modelsOf(one.account) })),
      uses: linkedTo(config, name).map((account) => ({ account, models: modelsOf(account) })),
    }
  })
}
