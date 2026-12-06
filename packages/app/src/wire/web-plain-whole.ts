import { type PublishPreview, previewPublish, publishTemplate, readPersonas } from '@tade/core'
import { SERVER_RUNS_AS_YOU } from '@tade/core/pure'
import type { ExtensionWhole } from '@tade/extensions-core'
import type { ServerWhole } from '@tade/mcp-core'
import {
  AtMachine,
  type Block,
  byOf,
  type From,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type PlainPart,
  type PublishCall,
  partOf,
  pressOf,
  type ToolCall,
  wholeOf,
} from '@tade/web'
import { NAMED_LIKE_A_KEY } from './web-lanes.ts'
import type { PlainDoors } from './web-plain-acts.ts'

// All of what would be turned on or published, as a page shows it before the
// press — and the press, which reads all of it again.
//
// **What was shown is what happens.** The page is handed a digest of every word
// it was shown (`wholeOf`), and the press sends that back. The machine builds
// the words again, from the files as they are, and anything else is refused. So
// nothing a device sends says what to turn on: it only says which, and that it
// saw all of it.
//
// **Not all of it means no press.** A path, a key, a list of tools nobody has
// asked for, code nobody can read here: each is done at the machine.

/** What would happen, in full, or why it is not done from a device. */
export interface Whole {
  title: string
  /** It has happened already. */
  done: boolean
  blocks: Block[]
  /** Why it is done at the machine, or the empty string. */
  off: string
}

const AT_MACHINE = 'Do it at the machine.'
const NOT_WHOLE = `Not all of it can be shown here. ${AT_MACHINE}`
const NO_TOOLS = `Which tools it brings is not known until it has run. ${AT_MACHINE}`

const block = (name: string, words: string): Block => ({ name, words, code: false })
/** A command, code or a file, drawn so that every character is told from every other. */
const code = (name: string, words: string): Block => ({ name, words, code: true })
const lines = (all: readonly string[], none: string): string =>
  all.length === 0 ? none : all.join('\n')
/** Named as a key is, so what is beside it may be one. `api-key` is `api_key`. */
const likeAKey = (name: string): boolean => NAMED_LIKE_A_KEY.test(name.replaceAll('-', '_'))

/** One word a program is started with, so where it starts and ends is seen. */
const quoted = (word: string): string => JSON.stringify(word)

/** One tool server in full. */
export function serverWhole(one: ServerWhole): Whole {
  const { declaration: is, offered } = one
  const given = [...Object.entries(is.env), ...Object.entries(is.header)]
  const pairs = (all: Readonly<Record<string, string>>) =>
    lines(
      Object.entries(all).map(([name, value]) => `${name}: ${value}`),
      'Nothing',
    )
  const from = {
    catalogue: 'The list that comes with Tade',
    yours: 'Your config file on this machine',
    both: `The list that comes with Tade, with ${one.yours.join(', ')} from your config file`,
  }[one.from]
  const blocks = [
    block('Name', `${one.title} (${one.name})`),
    block('Where it came from', from),
    block('What it is for', one.description),
    ...(one.note === null ? [] : [block('Worth knowing', one.note)]),
    ...(is.command === null
      ? []
      : [code('What it runs', [is.command, ...is.args.map(quoted)].join('\n'))]),
    ...(is.url === null ? [] : [code('Which address it talks to', is.url)]),
    block(
      'How it is reached',
      `${is.command === null ? 'At its address' : 'Tade starts its program'} (${is.transport})`,
    ),
    ...(is.command === null
      ? []
      : [
          block(
            'How many run',
            is.scope === 'project' ? 'One in each project' : 'One, for everything',
          ),
          code('What its program is given', pairs(is.env)),
          block('Who it runs as', SERVER_RUNS_AS_YOU),
          ...(one.fetches
            ? [block('Downloads', 'It downloads its program every time it starts.')]
            : []),
        ]),
    ...(Object.keys(is.header).length === 0
      ? []
      : [code('Sent with every request', pairs(is.header))]),
    block(
      'Which key it uses',
      is.auth === 'none'
        ? 'None'
        : [`${is.auth}${is.authName === null ? '' : ` ${is.authName}`}`, ...is.variables].join(
            '\n',
          ),
    ),
    code('Only these tools', lines(is.tools, 'All it has')),
    ...(offered === null
      ? []
      : [
          block(
            `Tools it brings, as it answered on ${offered.asked.slice(0, 10)}`,
            toolLines(offered.tools.map((tool) => ({ ...tool, description: tool.summary }))),
          ),
          ...(offered.dropped.length === 0
            ? []
            : [
                block(
                  'Tools it has that are left out',
                  offered.dropped.map((tool) => `${tool.name}: ${tool.why}`).join('\n'),
                ),
              ]),
        ]),
    block('When', 'It connects the next time Tade starts.'),
  ]
  const hides =
    given.some(([name]) => likeAKey(name)) ||
    is.args.some((arg) => likeAKey(arg)) ||
    (is.url !== null && /[?@]/.test(is.url))
  const off =
    one.problem !== null
      ? `It is not ready: ${one.problem}. ${AT_MACHINE}`
      : offered === null
        ? NO_TOOLS
        : hides
          ? NOT_WHOLE
          : ''
  return { title: one.title, done: one.on, blocks, off }
}

/** One extension in full. One whose code this window never read is done at the machine. */
export function extensionWhole(one: ExtensionWhole): Whole {
  const { loaded } = one
  const yours = loaded.source === 'yours'
  const blocks = [
    block('Name', `${loaded.title} (${loaded.name})`),
    block(
      'Where it came from',
      yours ? 'Your extensions folder on this machine' : 'It comes with Tade',
    ),
    block('What it is for', loaded.description),
    block(
      'What it runs',
      yours ? 'The code below, inside Tade, as you' : 'Tade’s own code, inside Tade',
    ),
    block('Tools it brings', toolLines(loaded.tools)),
    block(
      'Buttons it adds',
      lines(
        loaded.actions.map((each) => each.title),
        'None',
      ),
    ),
    block('What it can watch for', lines(one.watches, 'Nothing')),
    block('Lists it adds', lines(one.lists, 'None')),
    block('What it adds to agents', lines(one.harness, 'Nothing')),
    ...(one.files ?? []).map((file) => code(`Code: ${file.path}`, file.words)),
    block('When', 'At once.'),
  ]
  const off =
    loaded.state === 'broken'
      ? `It is broken. ${AT_MACHINE}`
      : !one.imported
        ? NO_TOOLS
        : yours && one.files === null
          ? NOT_WHOLE
          : ''
  return { title: loaded.title, done: loaded.state !== 'off', blocks, off }
}

/** One Tade wrote for itself: its tools are known only once it has run. */
export function writtenWhole(one: { name: string; on: boolean }): Whole {
  return { title: one.name, done: one.on, blocks: [], off: NO_TOOLS }
}

/** A template as publishing it now would write it. */
export function publishWhole(name: string, one: PublishPreview): Whole {
  const base = { title: name, done: false, blocks: [], off: '' }
  if (one.kind === 'refused') return { ...base, off: one.problems.join(' ') }
  if (one.kind === 'unchanged') {
    return { ...base, done: true, off: `Version ${one.version} is published already.` }
  }
  return {
    ...base,
    blocks: [
      block('Template', name),
      block('Version', `${one.version}. A published version never changes.`),
      ...(one.warnings.length === 0 ? [] : [block('Warnings', one.warnings.join('\n'))]),
      code('All of it, as it will be kept', one.snapshot),
    ],
  }
}

const toolLines = (all: readonly { name: string; description: string }[]): string =>
  lines(
    all.map((tool) => `${tool.name}\n${tool.description}\n`),
    'None',
  )

/** What a press sends back for this, or why there is no press. */
function rev(whole: Whole, known: readonly string[]): { was: string } | { off: string } {
  if (whole.off !== '') return { off: whole.off }
  const was = wholeOf(whole.blocks, known)
  return was === null ? { off: NOT_WHOLE } : { was }
}

/** The part of a page that shows all of it, with its one press under it. */
export function wholePart(
  whole: Whole,
  known: readonly string[],
  press: {
    verb: 'enable' | 'publish' | 'move'
    words: string
    /** The project it is about; this machine, where it is left out. */
    about?: string
    typed: Record<string, string>
    done: string
  },
): PlainPart {
  const read = rev(whole, known)
  const says = whole.done ? press.done : 'off' in read ? read.off : ''
  return partOf('whole', whole.title, {
    said: says,
    blocks: whole.blocks,
    presses: whole.done
      ? []
      : [
          pressOf(press.verb, press.words, 'was' in read ? read.was : '', {
            about: press.about ?? '',
            typed: press.typed,
            off: 'off' in read ? AT_MACHINE : '',
            // Tade moves work the Desk will not (`tade_task_move`); a tool or a template it never turns on.
            tade:
              'off' in read && press.verb === 'move'
                ? `move ${press.typed.task} to ${press.typed.to}`
                : '',
            sure: 'Press again, then use your passkey',
            proof: 'always',
          }),
        ],
  })
}

/** What was shown is still all of it: throws where it is not. */
export function same(whole: Whole, was: string, known: readonly string[]): void {
  const read = rev(whole, known)
  if ('off' in read) throw new AtMachine(read.off)
  if (read.was !== was) throw new Moved(`${whole.title} has changed since it was shown`, read.was)
}

/** Turn one of this machine's own on, where all of it was shown and is still that. */
export async function enable(
  doors: PlainDoors,
  call: ToolCall,
  from: From,
  said: (words: string) => string,
): Promise<Outcome> {
  const tools = doors.face().tools
  if (tools === undefined) throw new NotOffered('this window turns none of them on or off')
  const whole = await tools.whole(call.kind, call.name)
  if (whole === null) throw new NotThere(`there is no ${call.kind} called ${call.name}`)
  if (whole.done) return { did: false, rev: call.was, said: 'It is on already.' }
  same(whole, call.was, doors.known())
  // Nothing is waited for between that check and the write this starts with.
  const words = await tools.turnOn(call.kind, call.name, byOf(from))
  return { did: true, rev: call.was, said: said(words) }
}

/** Publish a draft, where all of it was shown and is still that. */
export async function publish(
  doors: PlainDoors,
  call: PublishCall,
  said: (words: string) => string,
): Promise<Outcome> {
  const { personas } = await readPersonas(doors.home)
  const now = await previewPublish({ home: doors.home, name: call.name, personas })
  const whole = publishWhole(call.name, now)
  if (whole.done) return { did: false, rev: call.was, said: whole.off }
  if (now.kind === 'refused') return { did: false, rev: call.was, said: said(whole.off) }
  same(whole, call.was, doors.known())
  const done = await publishTemplate({
    home: doors.home,
    name: call.name,
    personas,
    expect: now.hash,
  })
  if (done.kind === 'refused')
    return { did: false, rev: call.was, said: said(done.problems.join(' ')) }
  return { did: true, rev: call.was, said: said(`${call.name}@${done.version} is published.`) }
}
