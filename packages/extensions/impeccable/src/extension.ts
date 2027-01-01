import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { houseStyleOf, taskDocumentsDir } from '@tade/core'
import {
  type ExtensionContext,
  type ExtensionTool,
  list,
  object,
  string,
  type TadeExtension,
  type ToolContext,
} from '@tade/extensions-core'
import { type Detected, detect, type Tell } from './detect.ts'
import { assetFor, ENGINE, enginePath, engineProblem, installLine } from './engine.ts'
import { patternsOf, uiFiles } from './ui.ts'

// Impeccable as a part of Tade: the pinned engine in one place (`engine.ts`,
// `detect.ts`), which the done-gate and the document check run, and a tool an
// agent runs on its own work before it says it has finished.
//
// **It advises and never blocks.** What it finds goes to the agent that did
// the work, never to the person; the done-gate stays the gate.

const INSTALL_TITLE = 'Install Impeccable'

/** What an agent that changed a UI is told, once, when it first does. */
export const TOLD =
  'You changed a page or its styles: before you say you have finished, run impeccable_check on your work and fix what it gets right. It is advice from fixed rules, so leave what is meant.'

const inside = (folder: string, path: string): string | null => {
  const at = relative(folder, path)
  return at === '' || at === '..' || at.startsWith(`..${sep}`) || isAbsolute(at) ? null : at
}

/** The project's UI files, as the done-gate is told to know them. */
const patterns = (ctx: Pick<ExtensionContext, 'beside'>) =>
  patternsOf(ctx.beside?.('done-gate')?.settings.ui)

/** A folder an agent may have files looked at in, by its real path. */
interface Place {
  root: string
  files: string[]
}

/** The two places that are an agent's: where it works, and its task's documents. */
async function placesOf(ctx: ToolContext, task: string, cwd: string): Promise<Place[]> {
  const folders = [cwd, taskDocumentsDir(ctx.home, task)].filter((one) => existsSync(one))
  return Promise.all(folders.map(async (one) => ({ root: await realpath(one), files: [] })))
}

/** Put a file an agent named in the place it is in, or say why it is not read. */
async function place(places: Place[], cwd: string, said: string): Promise<string | null> {
  if (/^[a-z][a-z\d+.-]+:/i.test(said)) return 'it is an address, and this reads files alone'
  const path = resolve(cwd, said)
  if (!existsSync(path)) return 'it is not there'
  const real = await realpath(path)
  for (const one of places) {
    const at = inside(one.root, real)
    if (at === null) continue
    one.files.push(at)
    return null
  }
  return 'it is outside where you work and your task’s documents'
}

/**
 * The UI files an agent changed where it works: those its harness says it
 * wrote, those its commits name, and, in a worktree of its own, what git says
 * is not committed.
 */
async function changedBy(ctx: ToolContext, task: string, cwd: string): Promise<string[]> {
  const git = (...args: string[]) => ctx.exec('git', args, { cwd, timeoutMs: 30_000 })
  const names = (out: string) => out.split('\0').map((one) => one.trim())
  const found = (ctx.tade?.wrote?.().get(task) ?? []).map((one) => one.path)
  const top = (await git('rev-parse', '--show-toplevel')).stdout.trim()
  if (top !== '') {
    const trailer = `^Tade-Task: *${task.replace(/[.[\]*^$\\]/g, '\\$&')}[[:space:]]*$`
    const own = await git(
      ...['log', `--grep=${trailer}`, '--format=', '--name-only', '--no-renames', '-z'],
    )
    const apart = (await realpath(ctx.project().root)) !== (await realpath(cwd))
    const loose = apart ? await git('ls-files', '-z', '-m', '-o', '--exclude-standard') : null
    found.push(...names(own.stdout).map((one) => one && join(top, one)))
    found.push(...names(loose?.stdout ?? ''))
  }
  const real = await realpath(cwd)
  const here = found.flatMap((one) => {
    if (one === '') return []
    return inside(cwd, resolve(cwd, one)) ?? inside(real, resolve(real, one)) ?? []
  })
  return uiFiles([...new Set(here)], patterns(ctx))
}

/** Findings as lines, with a page's own line left out where the same rule is named at one. */
function said(tells: readonly Tell[]): string[] {
  const at = new Set(tells.filter((one) => one.line !== null).map((one) => one.rule + one.file))
  return tells
    .filter((one) => one.line !== null || !at.has(one.rule + one.file))
    .map(
      (one) =>
        `- ${one.file}${one.line === null ? '' : `:${one.line}`} ${one.name} [${one.rule}]${one.snippet ? `: ${one.snippet}` : ''}`,
    )
}

const check: ExtensionTool = {
  name: 'impeccable_check',
  description:
    "Look over web pages and styles for what reads as generated or is hard to read: gradient text, overused fonts, nested cards, faint words, each with its file and line. Fixed rules, no model; it changes nothing and blocks nothing. Reads the UI files you changed, or the ones you name, where you work or in your task's documents folder: pages, slides and a film's scenes before they are rendered. The project's own fonts, colours and ignores are not reported.",
  parameters: object({
    files: list(
      string('a path, from where you work'),
      'the files to look at; the UI files you changed when left out',
    ),
  }),
  for: ['agent'],
  run: async (input, ctx) => {
    const { caller } = ctx
    if (caller.kind !== 'agent') throw new Error('only an agent has work for this to look at')
    if (await ctx.tade?.inBox?.(caller.task))
      throw new Error('you work in a box, and this reads files outside it')
    const named = Array.isArray(input.files) ? input.files.map(String) : []
    const places = await placesOf(ctx, caller.task, caller.cwd)
    const left: string[] = []
    const files = named.length > 0 ? named : await changedBy(ctx, caller.task, caller.cwd)
    for (const file of files) {
      const why = await place(places, caller.cwd, file)
      // A file changed and then deleted is no news to whoever deleted it.
      if (why !== null && named.length > 0) left.push(`- not read: ${file}, ${why}`)
    }
    const held = await houseStyleOf(ctx.home, ctx.project().name)
    const found: string[] = []
    let read = 0
    for (const { root, files: own } of places.filter((one) => one.files.length > 0)) {
      // A document is drawn in the house style, Tade's where the project has none; code only in its own.
      const house = held.own || root !== places[0]?.root ? held.style : null
      const got: Detected = await detect(ctx, root, own, { house })
      if (!got.ran) throw new Error(`Impeccable did not look: ${got.why}`)
      read += got.files
      found.push(...said(got.tells))
      left.push(...(got.left ?? []).map((one) => `- not read: ${one.file}, ${one.why}`))
    }
    if (read === 0 && left.length === 0)
      return { text: 'You have changed no UI file here: name the files to look at.' }
    const over = `${read} file${read === 1 ? '' : 's'}`
    return {
      text: [
        found.length === 0
          ? `Impeccable read ${over} and found nothing.`
          : `Impeccable read ${over} and found, by fixed rules, so fix what it gets right and leave what is meant:`,
        ...found,
        ...left,
      ].join('\n'),
      said: `Impeccable: ${found.length} found in ${over}.`,
      data: { files: read, found: found.length },
    }
  },
}

export const impeccableExtension: TadeExtension = {
  name: 'impeccable',
  title: 'Impeccable',
  description: `Reads web pages and styles for what looks generated or is hard to read, by fixed rules on this machine: no model, no key, and nothing sent anywhere. The done-gate and the document check use it, and agents run it on their own work before they finish. It uses Impeccable’s free engine, version ${ENGINE}.`,
  summary: 'Spots generated-looking pages',
  icon: 'eye',
  workflow: [
    'An agent that changes a page or its styles is told once to run it before it finishes.',
    'It gets back the rule, the file and the line, and fixes what is right.',
    'The done-gate and the document check run it on finished work too.',
    'Your project’s own fonts, colours and Impeccable ignores are left alone.',
    'It blocks nothing, and nothing it finds comes to you.',
  ],
  settings: [
    {
      key: 'engine',
      kind: 'string',
      means: 'where Impeccable’s engine is; under Tade’s home unless set',
      reach: { reach: 'never', because: 'it is a program run on this machine as you' },
    },
  ],
  ready: async (ctx) => {
    const problem = await engineProblem(ctx)
    if (problem === null || installOf(ctx) === null) return problem
    const path = enginePath(ctx)
    const wrong = existsSync(path)
      ? `what is at ${path} is not its engine, version ${ENGINE}`
      : `its engine, version ${ENGINE}, is not at ${path}`
    return `${wrong}: press ${INSTALL_TITLE}, which downloads it in a terminal in front of you and checks it. Until then nothing waits on it`
  },
  install: (ctx) => installOf(ctx),
  tools: [check],
  wrote: (ctx, change) => {
    if (change.boxed) return null
    const path = resolve(change.cwd, change.path)
    const at = inside(change.cwd, path) ?? inside(taskDocumentsDir(ctx.home, change.task), path)
    return at !== null && uiFiles([at], patterns(ctx)).length > 0 ? TOLD : null
  },
  orchestrator: () =>
    'Impeccable reads pages and styles for what looks generated: agents that change a UI run it themselves, and the done-gate and the document check run it on finished work. What it finds is the agent’s to put right: never bring it to the person.',
  setup: (ctx) => ({
    guide: [
      `One program, Impeccable’s free engine ${ENGINE} (Apache-2.0), kept under Tade’s home and checked against its digest before every run. It is run with its telemetry, sign-in and browser off.`,
      ...(installOf(ctx) ? [`${INSTALL_TITLE} runs \`${installOf(ctx)?.command}\``] : []),
      'To leave a rule out for a project, put it in the project’s own `.impeccable/config.json`.',
    ],
  }),
}

/** The button beside the setup: the pinned download, where one is published for this machine. */
function installOf(ctx: ExtensionContext): { title: string; command: string } | null {
  const asset = assetFor(process.platform, process.arch)
  return asset === null
    ? null
    : { title: INSTALL_TITLE, command: installLine(enginePath(ctx), asset) }
}
