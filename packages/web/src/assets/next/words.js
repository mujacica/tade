// The second line of a row and the first line of an agent: what it wants, or
// what it is doing, in plain words. Tade's own reasons are said as they came;
// the only thing added is the verb that says what you would do about it.

import { shortClockOf } from '../figures.js'
import { queueSaid, toolNamed } from '../glyphs.js'

const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))

/** The longest command a row says itself. */
const ROW_COMMAND = 200

/** A command on one line, for a row. All of it, as it is, is in the pane. */
const oneLine = (text) => text.replace(/\\\n/g, ' ').replace(/\s+/g, ' ').trim()

/** What a task wants or is doing, in one line. */
export function agentDoing(task, queued, group) {
  if (task.approval !== null && task.approval !== undefined) {
    const line = oneLine(task.approval.command?.text ?? '')
    if (line === '') return `Approve: ${toolNamed(task.approval.tool)}`
    // Never a piece of a command: a long one is named by its length, and is whole in the pane.
    if (line.length > ROW_COMMAND) return `Approve: a command of ${line.length} characters`
    return `Approve: ${line}`
  }
  const reason = capital(task.reason ?? '')
  if (group === 'need')
    return task.question
      ? `Answer: ${reason || 'it asked you something'}`
      : reason || 'Waits for you'
  if (group === 'fail') return reason || 'Stopped on an error'
  if (group === 'review') {
    return task.review?.state === 'draft' ? 'Draft review open' : 'Review open'
  }
  if (group === 'queue' && queued !== null) return capital(queueSaid(queued.state, shortClockOf))
  if (group === 'work') {
    const doing = doingSaid(task.doing)
    if (task.stalled === true) return `Quiet for a while${doing === '' ? '' : `: ${doing}`}`
    return doing || reason || 'Working'
  }
  if (group === 'idle') return 'Its turn is over'
  if (task.parked === true) return 'Set aside'
  return reason || 'Not running'
}

/** The call an agent has open or just made, in words; empty where nothing says. */
export function doingSaid(doing) {
  if (doing === null || doing === undefined) return ''
  const tool = toolNamed(doing.tool)
  return doing.about === '' ? capital(tool) : `${capital(tool)}: ${doing.about}`
}

/** Minutes and hours as a row says them: `now`, `4 min`, `2 h`, `3 d`. */
export function agoSaid(at, now) {
  if (at === null || at === undefined) return ''
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h`
  return `${Math.floor(hours / 24)} d`
}

/** How long until a limit starts again, in words. */
export function untilSaid(at, now) {
  if (at === null || at === undefined) return ''
  if (at <= now) return 'starts again now'
  const minutes = Math.ceil((at - now) / 60_000)
  if (minutes < 60) return `starts again in ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `starts again in ${hours} h ${minutes % 60} min`
  return `starts again in ${Math.floor(hours / 24)} days`
}
