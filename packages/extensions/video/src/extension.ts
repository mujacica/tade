import { existsSync } from 'node:fs'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expandHome, isBelow, located, taskDocumentsDir, taskFolder } from '@tade/core'
import {
  type ExtensionTool,
  list,
  number,
  object,
  oneOf,
  string,
  type TadeExtension,
  type ToolContext,
} from '@tade/extensions-core'
import { type Film, filmFrom, filmPaths, KINDS, notLooked, notSpoken, pageKey } from './film.ts'
import { machineProblem, missing } from './machine.ts'
import { begin, dress, readScript, recorder, stepOf } from './prepare.ts'

// Films about a subject, made by an agent out of pages and a voice: what is
// said in `film.json`, what is seen in `index.html`, both in `<film>.scenes`,
// and the film, its poster and its captions beside that folder, in the task's
// documents, where the Inbox, the gallery and its thread already open one.
//
// **What takes minutes is a job its agent leaves running** (`startJob`): it is
// drawn and stopped like any other, its last line is the agent's live message,
// and the agent is told how it ended. **Nothing is installed unasked and no
// service is called**: what is missing is named with the press for it.

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const figure = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

/** The nearest folder of a path that is there, by its real name: a link out of a place is out of it. */
async function realFolder(path: string): Promise<string> {
  for (let at = path; ; at = dirname(at)) if (existsSync(at)) return realpath(at)
}

interface Of {
  task: string
  project: string
  folder: string
  /** Where a step's own working files are. */
  work: string
}

/** The film an agent named, in its documents or where it works, or why it is not its to make. */
async function filmOf(ctx: ToolContext, said: string): Promise<Of> {
  const { caller } = ctx
  if (caller.kind !== 'agent') throw new Error('a film is made by the agent that writes it')
  if (await ctx.tade?.inBox?.(caller.task))
    throw new Error('you work in a box, and a film is made outside it')
  const documents = taskDocumentsDir(ctx.home, caller.task)
  const given = expandHome(said)
  const path = (isAbsolute(given) ? given : resolve(documents, given)).replace(
    /\.(mp4|scenes)$/i,
    '',
  )
  const name = basename(path)
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(name))
    throw new Error('a film has a plain name, like "leap-years"')
  const real = await realFolder(`${path}.scenes`)
  const places = await Promise.all([documents, caller.cwd].map(realFolder))
  const asked = [documents, caller.cwd].some((one) => isBelow(path, one))
  // A documents folder not made yet is known by what is over it.
  if (!asked || !places.some((one) => real === one || isBelow(real, one)))
    throw new Error(`a film is kept in your task’s documents, ${documents}, or where you work`)
  const project = ctx.project().name
  const work = join(ctx.home, 'video', 'work', project, taskFolder(caller.task), name)
  return { task: caller.task, project, folder: `${path}.scenes`, work }
}

/** What a film says, read; and the kit beside it, in the project's style as it is now. */
async function ready(ctx: ToolContext, said: string): Promise<Of & { film: Film }> {
  const of = await filmOf(ctx, said)
  const problem = machineProblem(ctx)
  if (problem !== null) throw new Error(problem)
  if (!existsSync(filmPaths(of.folder).script))
    throw new Error(`there is no film.json in ${of.folder}: start one with video_start`)
  const film = filmFrom(await readScript(of.folder), {
    voice: text(ctx.settings.voice) || undefined,
    speed: figure(ctx.settings.speed),
  })
  await dress(ctx, of.folder, of.project)
  return { ...of, film }
}

/** A step left running as the agent's job, and what it is told meanwhile. */
async function leave(
  ctx: ToolContext,
  of: Of & { film: Film },
  step: 'voice' | 'render',
  what: string,
): Promise<{ text: string; said: string }> {
  const startJob = ctx.tade?.startJob
  if (!startJob) throw new Error('this needs Tade’s window, which runs what takes minutes')
  const { command } = await stepOf(ctx, step, of.film, of.folder, { work: of.work })
  const minutes = figure(ctx.settings.render_minutes)
  await startJob(of.task, {
    what,
    command,
    cwd: of.folder,
    ...(minutes !== undefined && minutes > 0 ? { minutes } : {}),
  })
  return {
    text: `${what}: started, and it takes some minutes. End your turn: you are told when it ends, with what it found. video_stop ends it.`,
    said: `${what}.`,
  }
}

const FILM = string(
  'the film’s name, like "leap-years": it is kept in your task’s documents. A path to one where you work is taken too',
)

const STEP = object(
  {
    do: oneOf(['click', 'type', 'press', 'scroll', 'point', 'box', 'wait'], 'what to do'),
    at: string('the one element it is done to, as a Playwright selector: button:text("Save")'),
    text: string('what is typed, or the key pressed'),
    by: number('how far a scroll goes, in pixels'),
    hold: number('seconds to stay afterwards; 0.8 when left out'),
    still: string('also keep a picture of the page then, under this name'),
  },
  ['do'],
)

const tools: readonly ExtensionTool[] = [
  {
    name: 'video_start',
    description:
      'Start a film about a subject: makes its folder with film.json (what is said, scene by scene) and index.html (what is seen) for you to write, in the project’s house style. Read the make-a-film skill first. What is already written is left alone.',
    parameters: object(
      { film: FILM, title: string('its title'), kind: oneOf(KINDS, 'what it is') },
      ['film', 'title', 'kind'],
    ),
    for: ['agent'],
    run: async (input, ctx) => {
      const of = await filmOf(ctx, text(input.film))
      const kind = KINDS.find((one) => one === input.kind)
      if (!kind) throw new Error(`a film is one of ${KINDS.join(', ')}`)
      const made = await begin(of.folder, text(input.title), kind)
      await dress(ctx, of.folder, of.project)
      const problem = machineProblem(ctx)
      return {
        text: [
          made.length > 0
            ? `Write these two:`
            : 'It is there already, and nothing was written over:',
          `- ${filmPaths(of.folder).script}`,
          `- ${filmPaths(of.folder).page}`,
          `The pattern to follow is patterns/${kind}.md of the make-a-film skill.`,
          ...(problem === null ? [] : ['', `It cannot be spoken or drawn here yet: ${problem}.`]),
        ].join('\n'),
        said: `Started the film ${basename(of.folder, '.scenes')}.`,
      }
    },
  },
  {
    name: 'video_record',
    description:
      'Record a real page being used, for a product demo or a walkthrough: opens an address or an .html file, clicks, types and scrolls as you say, and keeps a smooth recording in the film’s captures, with the second and the box of every step for the camera. Only on made-up data: never a page with somebody’s own.',
    parameters: object(
      {
        film: FILM,
        name: string('what the recording is called'),
        url: string('an http address, or a file where you work'),
        steps: list(STEP, 'what is done, in order'),
        width: number('of the window, in pixels; 1280 when left out, 390 for a phone'),
        height: number('of the window; 720 when left out, 844 for a phone'),
        scheme: oneOf(['light', 'dark'], 'light when left out'),
        clock: string('the time the page is told it is, like 2027-01-04T10:00:00Z'),
      },
      ['film', 'name', 'url', 'steps'],
    ),
    for: ['agent'],
    deadlineMs: 20 * 60_000,
    run: async (input, ctx) => {
      const of = await filmOf(ctx, text(input.film))
      const problem = machineProblem(ctx)
      if (problem !== null) throw new Error(problem)
      const steps = Array.isArray(input.steps) ? (input.steps as Record<string, unknown>[]) : []
      const plain = (said: string) => /^[a-z0-9][a-z0-9-]*$/.test(said)
      const name = text(input.name)
      const stills = steps.map((one) => text(one.still)).filter((one) => one !== '')
      if (![name, ...stills].every(plain))
        throw new Error('a recording and its pictures have names of small letters, like "sign-up"')
      const clock = text(input.clock) || '2027-01-04T10:00:00Z'
      if (Number.isNaN(Date.parse(clock))) throw new Error(`${clock} is not a time`)
      const size = (value: unknown, unset: number) =>
        Math.min(2560, Math.max(240, Math.round(figure(value) ?? unset)))
      const width = size(input.width, 1280)
      const stem = join(of.folder, 'captures', name)
      const job = {
        url: await addressOf(ctx, text(input.url)),
        steps,
        stem,
        out: `${stem}.mp4`,
        width,
        height: size(input.height, 720),
        // Sharp when the camera is close: twice a desk's pixels, three times a phone's.
        scale: width < 600 ? 3 : 2,
        scheme: input.scheme === 'dark' ? 'dark' : 'light',
        clock,
        ffmpeg: located('ffmpeg', ctx.env),
      }
      await mkdir(dirname(stem), { recursive: true })
      const { script, playwright } = await recorder(ctx)
      const ran = await ctx.exec(process.execPath, [script, playwright, JSON.stringify(job)], {
        timeoutMs: 19 * 60_000,
      })
      if (ran.code !== 0)
        throw new Error(`it was not recorded: ${(ran.stderr || ran.stdout).trim().slice(-800)}`)
      const made = JSON.parse(ran.stdout) as {
        size: [number, number]
        seconds: number
        steps: {
          do: string
          at?: string
          from: number
          acted: number
          to: number
          box?: number[]
        }[]
      }
      return {
        text: [
          `Recorded captures/${name}.mp4, ${made.seconds.toFixed(1)} s, ${made.size.join('×')} pixels. Each step, in its own seconds and pixels:`,
          ...made.steps.map(
            (one, n) =>
              `${n + 1}. ${one.do}${one.at ? ` ${one.at}` : ''}: ${one.from} to ${one.to} s, done at ${one.acted}${one.box ? `, box ${one.box.join(', ')}` : ''}`,
          ),
          ...stills.map((one) => `- picture: captures/${name}-${one}.png`),
          'Open it before you use it: a page half loaded, cut off or showing somebody’s own data is recorded again.',
        ].join('\n'),
        said: `Recorded ${name}, ${made.seconds.toFixed(0)} seconds.`,
      }
    },
  },
  {
    name: 'video_voice',
    description:
      'Speak a film’s film.json on this machine, free, with the second of every word for the picture to move on. Takes some minutes and runs in the background: you are told when it ends. A scene whose words did not change keeps its sound.',
    parameters: object({ film: FILM }, ['film']),
    for: ['agent'],
    run: async (input, ctx) => {
      const of = await ready(ctx, text(input.film))
      return leave(ctx, of, 'voice', `Speaking the film ${basename(of.folder, '.scenes')}`)
    },
  },
  {
    name: 'video_look',
    description:
      'Draw stills of a film before it is rendered, three a scene or at the seconds you name, and check its pages: words cut off or overlapping, faint words, errors. Look at every still yourself. A film is not rendered until its pages were looked at as they now are.',
    parameters: object(
      {
        film: FILM,
        at: list(number('a second of the film'), 'where to look, when not everywhere'),
      },
      ['film'],
    ),
    for: ['agent'],
    deadlineMs: 20 * 60_000,
    run: async (input, ctx) => {
      const of = await ready(ctx, text(input.film))
      const problem = await notSpoken(of.film, of.folder)
      if (problem !== null) throw new Error(problem)
      const at = Array.isArray(input.at)
        ? input.at.flatMap((one) => (figure(one) !== undefined ? [Number(one)] : []))
        : []
      const { args } = await stepOf(ctx, 'look', of.film, of.folder, { work: of.work, at })
      const ran = await ctx.exec(process.execPath, args, {
        timeoutMs: 19 * 60_000,
        maxBuffer: 4 << 20,
      })
      if (ran.code !== 0)
        throw new Error(`it was not looked at: ${(ran.stderr || ran.stdout).trim().slice(-2500)}`)
      // Only a look at all of it lets it be rendered: one still says nothing of the rest.
      if (at.length === 0)
        await writeFile(
          filmPaths(of.folder).looked,
          JSON.stringify({ key: await pageKey(of.folder) }),
        )
      return { text: ran.stdout.trim(), said: 'Looked at the film’s stills.' }
    },
  },
  {
    name: 'video_render',
    description:
      'Render a film whose stills you looked at: an .mp4 any phone plays, with its poster and captions beside it, checked when it is done. Takes minutes and runs in the background, its progress in your thread: you are told when it ends. Hand over the .mp4 as your document then.',
    parameters: object({ film: FILM }, ['film']),
    for: ['agent'],
    run: async (input, ctx) => {
      const of = await ready(ctx, text(input.film))
      const problem = (await notSpoken(of.film, of.folder)) ?? (await notLooked(of.folder))
      if (problem !== null) throw new Error(problem)
      return leave(ctx, of, 'render', `Rendering the film ${basename(of.folder, '.scenes')}`)
    },
  },
  {
    name: 'video_stop',
    description: 'Stop the voice or the render of yours that is running.',
    parameters: object({}),
    for: ['agent'],
    run: async (_input, ctx) => {
      const { caller } = ctx
      if (caller.kind !== 'agent') throw new Error('an agent stops its own film')
      const was = await ctx.tade?.stopJob?.(caller.task)
      return { text: was ? 'Stopped.' : 'Nothing of yours is running.' }
    },
  },
]

/** What the recorder opens: an address, or a page where the agent works or in its documents. */
async function addressOf(ctx: ToolContext, said: string): Promise<string> {
  if (/^https?:\/\//i.test(said)) return new URL(said).href
  if (/^[a-z][a-z\d+.-]+:/i.test(said) && !isAbsolute(said))
    throw new Error('a recording opens an http address, or a file where you work')
  const { caller } = ctx
  if (caller.kind !== 'agent') throw new Error('a page is recorded by the agent whose film it is')
  const path = resolve(caller.cwd, expandHome(said))
  if (!existsSync(path)) throw new Error(`${said} is not there`)
  const real = await realpath(path)
  for (const one of [caller.cwd, taskDocumentsDir(ctx.home, caller.task)])
    if (existsSync(one) && isBelow(real, await realpath(one))) return pathToFileURL(real).href
  throw new Error(`${said} is outside where you work and your task’s documents`)
}

export const videoExtension: TadeExtension = {
  name: 'video',
  title: 'Video',
  description:
    'Makes films about a subject: product demos, walkthroughs, explainers and short presentations, spoken by a free voice on this machine.',
  summary: 'Films with a voice',
  icon: 'file',
  workflow: [
    'Ask Tade for a film about something, and say who it is for.',
    'An agent writes the scenes, speaks them and looks at every one before rendering.',
    'It renders in the background. Its thread says how far it is, and you can stop it.',
    'The film comes to your Inbox with a picture and captions, and plays there.',
  ],
  root: ROOT,
  settings: [
    {
      key: 'voice',
      kind: 'string',
      means:
        'the Kokoro voice a film is spoken in, where the film names none (af_heart unless set)',
      reach: { reach: 'asked', because: 'it decides how your films sound' },
    },
    {
      key: 'speed',
      kind: 'number',
      means: 'how fast it speaks, from 0.7 to 1.3 (0.92 unless set)',
      reach: { reach: 'asked', because: 'it decides how your films sound' },
    },
    {
      key: 'render_minutes',
      kind: 'number',
      means: 'minutes after which a voice or a render is stopped (no limit unless set)',
      reach: {
        reach: 'asked',
        because: 'it decides what may run on your machine and for how long',
      },
    },
    {
      key: 'runner',
      kind: 'string',
      means: 'the folder holding the pinned Playwright; the done-gate’s unless set',
      reach: { reach: 'never', because: 'it holds programs run on this machine as you' },
    },
  ],
  ready: async (ctx) => machineProblem(ctx),
  install: (ctx) => missing(ctx)[0]?.install ?? null,
  tools,
  orchestrator: () =>
    'A film, a product demo, a walkthrough or an explainer is an agent’s work with the make-a-film skill. Say in the task what it is about, who it is for and roughly how long. Everything is made on this machine with a free voice, and rendering takes minutes in the background: the agent is told when it ends, so never ask it how far it is. It hands the film over as its document.',
  agents: () =>
    'For a film, read the make-a-film skill and use the video_ tools: never render or speak one with programs of your own. video_voice and video_render run in the background: end your turn, and you are told when each ends.',
  setup: (ctx) => ({
    guide: [
      'Ask Tade for a film: say what it is about and who it is for.',
      'Three things make one, each by a press here: FFmpeg, the done-gate’s browser, and the film tools, about 900 MB. None costs anything, and what is said never leaves this machine.',
      ...missing(ctx).flatMap((one) =>
        one.install ? [`${one.install.title} runs \`${one.install.command}\``] : [],
      ),
    ],
    fields: [{ key: 'voice', label: 'Voice', kind: 'text', placeholder: 'af_heart' }],
  }),
  harness: { durable: { skills: ['skills/make-a-film'] } },
}
