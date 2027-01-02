// The second line of a row and the first line of an agent: what it wants, or
// what it is doing, in plain words. Tade's own reasons are said as they came;
// the only thing added is the verb that says what you would do about it.

import { shortClockOf } from '../figures.js'
import { queueSaid, toolNamed } from '../glyphs.js'

/** How long a message to an agent may be (`BOUNDS.said`). Longer is said, and never cut. */
export const STEER_MOST = 2_000

/** Why there is nothing to read: the machine's own words (`DOCUMENT_WHYS`, held equal by a test). */
export const WHYS = {
  early: 'Tade has not read them yet',
  off: 'this Tade does not read documents',
  none: 'there is no such document',
  'no version': 'that version is not kept any more',
  deleted: 'its file was deleted',
  missing: 'its file was never written',
  gone: 'its file is gone',
  moved: 'it was written again',
  'not text': 'it is not text',
  'long line': 'one line of it is too long to read here',
  'too big': 'the picture is too big to send',
  'too long': 'it is too long to draw as a page',
  unread: 'it could not be read',
  busy: 'too much is being read at once',
}

/** Whether a document is a page somebody opens, rather than words: the core's `isPage`. */
export const isPage = (name) => /\.html?$/i.test(name ?? '')

const DRAWN = [
  // An `.svg` can carry a script, so it is drawn as a page is: in the closed frame.
  ['page', /\.(html?|svg)$/i],
  ['markdown', /\.(md|markdown|mdx)$/i],
  ['picture', /\.(png|jpe?g|gif|webp|ico|heic)$/i],
  ['pdf', /\.pdf$/i],
  ['table', /\.csv$/i],
  ['film', /\.(mp4|m4v)$/i],
]

/** How one is drawn, by its name: a page as itself, markdown as it reads, anything else as typed. */
export const drawnAs = (name) => DRAWN.find(([, is]) => is.test(name))?.[0] ?? 'plain'

const KINDS = {
  ...{ page: 'Page', markdown: 'Document', picture: 'Picture', pdf: 'PDF', table: 'Table' },
  film: 'Film',
}

/** What one is, in a word, by its name: `Page`, `Document`, `DOCX`. */
export const kindWord = (name) => KINDS[drawnAs(name)] ?? (extOf(name).toUpperCase() || 'File')

/** Its type as its name says it: `pdf`, or nothing. */
export const extOf = (name) => /[^./]\.([a-z0-9]{1,12})$/i.exec(name)?.[1].toLowerCase() ?? ''

/** Another machine says why in a sentence of its own. */
export const whySaid = (why) => WHYS[why] ?? why

export const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))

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
  // What a gate holding it is doing, in the window's words: first, whatever else it is.
  if (task.gate?.length > 0 && task.question !== true) return task.gate[0]
  const reason = capital(task.reason ?? '')
  if (group === 'need') {
    const lane = laneAsked(task)
    if (lane !== null) return lane.form ? `Answer: ${lane.what}` : permissionSaid(lane.what)
    return task.question
      ? `Answer: ${reason || 'it asked you something'}`
      : reason || 'Waits for you'
  }
  if (group === 'fail') return reason || 'Stopped on an error'
  if (group === 'review') {
    return task.review?.state === 'draft' ? 'Draft review open' : 'Review open'
  }
  if (group === 'queue' && queued !== null) return capital(queueSaid(queued.state, shortClockOf))
  if (group === 'work') {
    const doing = doingSaid(task.doing)
    if (task.stalled === true) return `Quiet for a while${doing === '' ? '' : `: ${doing}`}`
    // The window's words (`view/rows.ts`'s `doing`): a gate's check or a wait (`waiting on CI`)
    // is its own word, never hidden under a tool or `working`.
    if (/^(checking · |waiting )/.test(task.reason ?? '')) return reason
    return doing || (reason && reason !== 'Agent running' ? reason : 'Working')
  }
  if (group === 'idle') {
    // Said it is finished and a gate holds it (`gateSays`): what holds it, never idle.
    return /^held · /.test(task.reason ?? '') ? reason : 'Idle · its turn is over'
  }
  // Finished is the journal's word. Merged without one says that it merged.
  if (group === 'done' && task.finished === true) {
    const said = oneLine(task.finishSaid?.words ?? '')
    return said === '' ? 'Finished' : `Finished · ${said}`
  }
  if (task.parked === true) return 'Set aside'
  return reason || 'Not running'
}

/** What a document wants of a person, in one line. `by` is who wrote it. */
export function docWants(doc, by) {
  if (doc.state !== 'written') return `${by} said it wrote it: ${whySaid(doc.state)}`
  if (doc.asked !== null) return `Answer ${by}: ${doc.asked.words}`
  if (isPage(doc.name)) return `Open the page ${by} made`
  const what = doc.summary === null ? '' : `: ${doc.summary.words}`
  return `Read what ${by} wrote${what}`
}

/**
 * What an agent has up in its own lane for a person: a question, which is
 * answered, or a yes/no, which is permission. `{ form, what }`, or null where
 * nothing is. Read off its reason: `asks you:`/`wants permission:`, then the
 * older `wants approval: … in its lane:`. A Tade older than the word saying
 * which is told by the form being what it is doing.
 */
export function laneAsked(task) {
  const now = SAID.exec(task?.reason ?? '')
  if (now !== null) return { form: now[1] === 'asks you', what: (now[2] ?? '').trim() }
  const said = LANE.exec(task?.reason ?? '')
  if (said === null) return null
  const what = said[2].trim()
  const form =
    said[1] === undefined
      ? task.doing?.about === what || ASKS.test(task.doing?.tool ?? '')
      : said[1] === 'a question'
  return { form, what }
}
/** `inLaneReason`'s two words for it: asked of you, or wanting permission (alone, with no line). */
const SAID = /^(asks you|wants permission)(?:: ([\s\S]*))?$/
const LANE =
  /^wants approval: (?:(a question|a yes\/no) )?in its lane: ([\s\S]*?)(?: \(\+\d+ more\))?$/
/** The calls that are a question put to the person. */
const ASKS = /^(ask_?user_?question|exit_?plan_?mode)$/i

/** A yes/no in its lane, as what it wants permission for. */
function permissionSaid(what) {
  const to = /^claude needs your permission to (.+?)\.?$/i.exec(what)
  if (to !== null) return `Wants permission to ${to[1]}`
  if (what === '' || what === 'a yes/no in its lane') return 'Wants permission at its own screen'
  return `Wants permission: ${what}`
}

/**
 * The call an agent has open or just made, as what it is doing: a short verb
 * and the file it is on, never the call itself (a command, a heredoc, JSON),
 * which is whole in its work. Empty where nothing says.
 */
export function doingSaid(doing) {
  if (doing === null || doing === undefined) return ''
  // Still being written, so about to be done: in the machine's own words.
  if (doing.next) return doing.next
  const about = typeof doing.about === 'string' ? doing.about.trim() : ''
  const raw = typeof doing.tool === 'string' ? doing.tool.replace(/^tade_/, '') : ''
  for (const [tool, said] of DOINGS) if (tool.test(raw)) return said(about)
  const named = capital(toolNamed(doing.tool))
  return plainAbout(about) ? `${named}: ${about}` : named
}

/** Prose short enough for a row: no braces, no line breaks, no shell. */
const plainAbout = (about) =>
  about !== '' && about.length <= 80 && !/[{}[\]<>|;$`\n=]|&&/.test(about)

/** The last part of a path, where `about` is one path and nothing else. */
const fileOf = (about) => {
  if (about === '' || /\s/.test(about) || about.length > 200) return ''
  return (
    about
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .at(-1) ?? ''
  )
}
const onFile = (verb, alone) => (about) => {
  const file = fileOf(about)
  return file === '' ? alone : `${verb} ${file}`
}

/** What a command is doing, by what it runs. */
function commandSaid(about) {
  if (
    /\b(vitest|jest|pytest|mocha|test:related|go test|cargo test|npm test|pnpm test|checks?_run)\b/.test(
      about,
    )
  )
    return 'Running the tests'
  if (/\bgit commit\b/.test(about)) return 'Committing'
  if (/\bgit push\b/.test(about)) return 'Pushing'
  if (/\bgit (diff|log|show|status|blame)\b/.test(about)) return 'Reading the history'
  if (/\b(npm|pnpm|yarn|bun) (i|install|add)\b/.test(about)) return 'Installing packages'
  if (/\b(tsc|build|biome|eslint|lint)\b/.test(about)) return 'Checking the code'
  if (/^\s*(cat|sed -n|head|tail|less|grep|rg|ls|find)\b/.test(about)) return 'Reading files'
  return 'Running a command'
}

/** Each kind of call, by its tool's name, and how it is said. */
const DOINGS = [
  [/^(bash|shell|exec|exec_command|run_?command|terminal|run_terminal_cmd)$/i, commandSaid],
  [
    /^(edit|multi_?edit|write|apply_?patch|str_replace\w*|notebook_?edit|create_file|write_file)$/i,
    onFile('Editing', 'Editing files'),
  ],
  [/^(read|view|read_file|open_file)$/i, onFile('Reading', 'Reading files')],
  [
    /^(grep|glob|search|find|ls|list_dir|codebase_search|file_search)$/i,
    () => 'Searching the files',
  ],
  [/^(web_?fetch|fetch)$/i, () => 'Reading a web page'],
  [/^web_?search$/i, () => 'Searching the web'],
  [/^(task|agent|subagent|spawn_agent)$/i, () => 'Working with a helper'],
  [/^todo_?write$/i, () => 'Updating its to-do list'],
  [/^exit_?plan_?mode$/i, () => 'Showing you its plan'],
  [
    /^ask_?user_?question$/i,
    (about) => (plainQuestion(about) ? `Asking you: ${about}` : 'Asking you'),
  ],
]

/** A question as it was asked: words, never the call's JSON. */
const plainQuestion = (about) => about !== '' && !/^[{[]/.test(about)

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
