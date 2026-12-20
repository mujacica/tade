import { askedIn, type Config, settingsOf, type TadeEvent } from '@tade/core'
import { modelQuestion } from '@tade/core/model-suggestions'
import type { ModelFinding } from '@tade/extension-models'
import {
  isOpenRouterModel,
  isPlace,
  LABEL,
  targetStamp,
  targetsOf,
} from '@tade/extension-models/advice'
import type { Finding } from '@tade/extensions-core'
import { type From, NotOffered, NotThere, type WebActing } from '@tade/web'
import { aloneOn } from '@tade/workbench/tasks'
import type { Wiring } from './context.ts'
import { settingRev } from './web-plain-settings.ts'

const SWITCH = 'Switch via OpenRouter'
const LEAVE = 'Not now'

function upgradeOf(value: unknown): ModelFinding['upgrade'] | null {
  const upgrade = value as Partial<ModelFinding['upgrade']> | null
  return upgrade &&
    isPlace(upgrade.place) &&
    typeof upgrade.stamp === 'string' &&
    isOpenRouterModel(upgrade.to)
    ? { place: upgrade.place, stamp: upgrade.stamp, to: upgrade.to }
    : null
}

const lock = (wire: Wiring) => `${wire.opts.home}#model-advice-inbox`
const questions = (wire: Wiring) =>
  wire.opts.client.events({ types: ['question_asked', 'question_answered'] })
const targetOf = (config: Config, upgrade: ModelFinding['upgrade']) =>
  targetsOf(config).find((it) => it.place === upgrade.place && targetStamp(it) === upgrade.stamp)

/** A question on the existing Inbox rail, not a prompt to the orchestrator. There may be
 * several projects with the watch enabled, but a comparison belongs to this home only. */
export async function offerModelAdvice(
  wire: Wiring,
  findings: readonly Finding[],
): Promise<number> {
  return aloneOn(lock(wire), async () => {
    const lines = await questions(wire)
    const seen = new Set(
      lines.filter((one) => one.type === 'question_asked').map((one) => one.detail.id),
    )
    const waiting = new Set(
      askedIn(lines)
        .filter((one) => one.answered === null)
        .map((one) => one.id),
    )
    let added = 0
    for (const item of findings) {
      const upgrade = upgradeOf((item as ModelFinding).upgrade)
      if (!upgrade || !modelQuestion(item.key))
        throw new Error('The model watch returned an unusable comparison.')
      if (seen.has(item.key) || !targetOf(wire.opts.config, upgrade)) continue
      await wire.opts.client.log.append({
        type: 'question_asked',
        detail: {
          id: item.key,
          question: item.title,
          options: [SWITCH, LEAVE],
          to: 'person',
          by: 'tade',
          upgrade,
        },
      })
      added++
      // A new comparison for a place replaces the one still waiting there, never a person's answer.
      for (const old of lines) {
        if (
          old.type !== 'question_asked' ||
          typeof old.detail.id !== 'string' ||
          !modelQuestion(old.detail.id) ||
          !waiting.has(old.detail.id) ||
          upgradeOf(old.detail.upgrade)?.place !== upgrade.place
        )
          continue
        await answered(wire, old.detail.id, 'Replaced by an updated comparison', null, 'tade')
      }
    }
    return added
  })
}

function questionLine(lines: readonly TadeEvent[], id: string): TadeEvent | undefined {
  return lines.find((one) => one.type === 'question_asked' && one.detail.id === id)
}

function answered(wire: Wiring, id: string, answer: string, picked: number | null, by: string) {
  return wire.opts.client.log.append({
    type: 'question_answered',
    detail: { id, answer, picked, by },
  })
}

/** Only the two displayed person presses get to this door. Neither a finding nor a tool call
 * can write a setting. Resolve the slot afresh; no path is accepted from a finding or device. */
export function answerModelAdvice(
  wire: Wiring,
  write: ((path: string, value: string, by: string) => Promise<string>) | undefined,
  id: string,
  picked: number | null,
  by: string,
): Promise<string> {
  return aloneOn(lock(wire), async () => {
    if (picked !== 0 && picked !== 1)
      throw new NotOffered('Choose Switch or Not now on this comparison.')
    const lines = await questions(wire)
    const line = questionLine(lines, id)
    const upgrade = upgradeOf(line?.detail.upgrade)
    if (
      !modelQuestion(id) ||
      !upgrade ||
      askedIn(lines).find((one) => one.id === id)?.answered !== null
    )
      throw new NotThere('That model comparison is no longer waiting.')
    let said = `Not now: ${LABEL[upgrade.place]} stays as configured.`
    if (picked === 0) {
      const at = targetOf(wire.opts.config, upgrade)
      if (
        !at ||
        !write ||
        !wire.opts.extensions
          ?.list()
          .some(
            (one) => one.name === 'models' && one.state === 'ready' && one.source === 'built-in',
          )
      )
        throw new NotOffered(
          'That comparison no longer applies. Choose Not now, or open Models for current suggestions.',
        )
      said = await write(at.path, upgrade.to, by)
    }
    await answered(wire, id, picked === 0 ? SWITCH : LEAVE, picked, by)
    return said
  })
}

/** The Inbox, like the Settings page, uses the existing person's set act. Its revision
 * is read here, and compared again by `set` before it calls `Settings.write`. */
export function setModelFromInbox(
  wire: Wiring,
  acting: Pick<WebActing, 'set'>,
  path: string,
  value: string,
  by: string,
): Promise<string> {
  const from: From =
    by === 'you' ? { how: 'local' } : { how: 'remote', device: by.slice('device '.length) }
  if (by !== 'you' && !by.startsWith('device '))
    throw new NotOffered('Only the person can accept a model comparison.')
  for (const group of settingsOf(wire.opts.config)) {
    const row = group.settings.find((one) => one.path === path && one.type.kind === 'model')
    if (row)
      return acting
        .set({ setting: row.path, value, was: settingRev(group, row) }, from)
        .then((done) => done.said)
  }
  throw new NotThere('That model setting is no longer on this machine.')
}
