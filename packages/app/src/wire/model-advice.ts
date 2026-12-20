import type { Config, SettingGroup } from '@tade/core'
import type { ModelSuggestions, SuggestedSetting } from '@tade/core/model-suggestions'
import type { ModelAdviceRead } from '@tade/extension-models'
import {
  indexSaid,
  isOpenRouterModel,
  priceSaid,
  SUGGEST,
  targetsOf,
} from '@tade/extension-models/advice'
import { type Wiring, why } from './context.ts'

const DAY = 24 * 60 * 60_000
const RETRY = 5 * 60_000

/** A shared look for the open Models page. Frames only read its last answer; the extension
 * keeps the slower daily network/cache cadence for the Desk, watch and tool too. */
export class ModelAdviceLook {
  private noted: {
    config: Config
    until: number
    read: ModelAdviceRead | null
    problem: string | null
  } | null = null
  private asking: Promise<void> | null = null
  private readonly wire: Wiring

  constructor(wire: Wiring) {
    this.wire = wire
  }

  enabled(): boolean {
    return (
      this.wire.opts.extensions
        ?.list()
        .some(
          (one) => one.name === 'models' && one.source === 'built-in' && one.state === 'ready',
        ) ?? false
    )
  }

  async look(): Promise<void> {
    if (!this.enabled()) return
    const config = this.wire.opts.config
    if (this.noted?.config === config && this.wire.now() < this.noted.until) return
    if (this.asking) return this.asking
    const host = this.wire.opts.extensions
    if (!host) return
    const keep = (read: ModelAdviceRead | null, problem: string | null) => {
      const until = read && !read.warning ? read.at + DAY : this.wire.now() + RETRY
      this.noted = { config, read, problem, until }
    }
    this.asking = Promise.resolve()
      .then(() => host.call(SUGGEST, {}, { caller: { kind: 'you' } }))
      .then(
        (answer) => keep(answer.data as ModelAdviceRead, null),
        (error: unknown) => keep(null, why(error)),
      )
      .finally(() => {
        this.asking = null
      })
    await this.asking
    this.wire.draw()
  }

  rows(groups: SettingGroup[], combine = false): SettingGroup[] {
    if (!this.enabled()) return groups
    const config = this.wire.opts.config
    const held = this.noted?.config === config ? this.noted : null
    const targets = targetsOf(config)
    const answer = new Map<string, ModelSuggestions>()
    for (const at of targets) {
      const read = held?.read?.places.find((one) => one.place === at.place)
      const choices = read?.suggestions.filter((one) => isOpenRouterModel(one.model)) ?? []
      const note =
        held?.problem ??
        held?.read?.warning ??
        (read === undefined
          ? 'Reading OpenRouter…'
          : choices.length === 0
            ? 'No comparable OpenRouter alternatives.'
            : 'OpenRouter · API estimates, not plan cost')
      answer.set(at.path, {
        current: at.current ?? (at.place === 'fallback' ? 'no fallback' : 'the harness decides'),
        note,
        choices: choices.map((one) => ({
          value: one.model,
          figures: `${indexSaid(one)} · ${priceSaid(one.usd)}`,
          reason: one.reason,
        })),
      })
    }
    const advised = (one: SuggestedSetting): SuggestedSetting => {
      const suggestions = answer.get(one.path)
      return suggestions === undefined ? one : { ...one, suggestions }
    }
    const conductor = groups
      .find((one) => one.id === 'orchestrator')
      ?.settings.find((row) => row.path === 'orchestrator.model')
    return groups.map((group) =>
      group.id === 'models' || group.id === 'orchestrator'
        ? {
            ...group,
            settings: [
              ...(combine && group.id === 'models' && conductor
                ? [advised({ ...conductor, title: 'Orchestrator model' })]
                : []),
              ...group.settings.map(advised),
            ],
          }
        : group,
    )
  }
}
